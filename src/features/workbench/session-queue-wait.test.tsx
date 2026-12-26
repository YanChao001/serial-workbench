import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { QueueStatus } from "@serial-workbench/contracts";
import { SessionControls, type SessionControlsProps } from "./session-controls";
import {
  allowControlActions,
  controlLabels as labels,
  observeControlActions,
  target,
} from "./session-controls.test-fixtures";
import type { ReadQueue } from "./session-queue-wait";
import { session } from "./test-fixtures";

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function sample(pendingBytes: string): QueueStatus {
  return { pendingBytes, observedAt: "2026-11-08T00:00:01Z" };
}

function mount(
  readQueue: ReadQueue,
  options: Partial<SessionControlsProps> = {},
) {
  const props: SessionControlsProps = {
    mode: "controls",
    session: { ...session(), readOnly: true },
    target,
    operations: [],
    labels,
    invoke: vi.fn(),
    waitForOperation: vi.fn(),
    watchActions: allowControlActions,
    readQueue,
    ...options,
  };
  const view = render(<SessionControls {...props} />);
  return { ...view, props };
}

const start = () => screen.getByRole("button", { name: labels.osQueueWait });
const advance = async (ms: number) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};

it("samples on request in a read-only session and stops at a zero sample", async () => {
  const read = vi
    .fn<ReadQueue>()
    .mockResolvedValueOnce(sample("18446744073709551615"))
    .mockResolvedValueOnce(sample("0"));
  const { props } = mount(read);
  await advance(1000);
  expect(read).not.toHaveBeenCalled();
  expect(screen.getByRole("button", { name: labels.drain })).toBeDisabled();
  fireEvent.click(start());
  await advance(249);
  expect(read).toHaveBeenCalledTimes(1);
  expect(read.mock.calls[0]![0]).toEqual(target);
  expect(screen.getByText("18446744073709551615 B")).toBeInTheDocument();
  await advance(1);
  expect(screen.getByText("0 B")).toBeInTheDocument();
  expect(screen.getByText(labels.osQueueEmpty)).toBeInTheDocument();
  expect(screen.getByText(labels.osQueueHint)).toBeInTheDocument();
  await advance(5000);
  expect(read).toHaveBeenCalledTimes(2);
  expect(props.invoke).not.toHaveBeenCalled();
  expect(props.waitForOperation).not.toHaveBeenCalled();
});

it.each(["stop", "timeout"])(
  "keeps the last sample after %s and ignores a late zero",
  async (reason) => {
    let resolve!: (value: QueueStatus) => void;
    const read = vi
      .fn<ReadQueue>()
      .mockResolvedValueOnce(sample("123"))
      .mockReturnValueOnce(
        new Promise<QueueStatus>((finish) => {
          resolve = finish;
        }),
      );
    mount(read);
    fireEvent.click(start());
    await advance(4999);
    expect(read).toHaveBeenCalledTimes(2);
    expect(screen.getByText(labels.osQueueWatching)).toBeInTheDocument();
    if (reason === "stop")
      fireEvent.click(screen.getByRole("button", { name: labels.osQueueStop }));
    else await advance(1);
    expect(read.mock.calls[1]![1].aborted).toBe(true);
    await act(async () => resolve(sample("0")));
    await advance(5000);
    expect(start()).toBeEnabled();
    expect(screen.getByText("123 B")).toBeInTheDocument();
    expect(
      screen.getByText(
        reason === "stop" ? labels.osQueueStopped : labels.osQueueTimeout,
      ),
    ).toBeInTheDocument();
    expect(read).toHaveBeenCalledTimes(2);
  },
);

it("keeps an active wait through renewal but clears it on read denial", async () => {
  const observer = observeControlActions();
  const read = vi.fn<ReadQueue>().mockResolvedValue(sample("88"));
  mount(read, { watchActions: observer.watchActions });
  const subscription = observer.subscriptions.find(
    ({ inputs }) => inputs[0]?.actionId === "tx.queueStatus",
  )!;
  expect(subscription.inputs).toEqual([
    { actionId: "tx.queueStatus", target, params: {} },
  ]);
  act(() => observer.publish(subscription, () => null));
  expect(start()).toBeDisabled();
  expect(screen.getByText(labels.noQueueSample)).toBeInTheDocument();
  act(() => observer.publish(subscription, () => true));
  fireEvent.click(start());
  await advance(100);
  act(() =>
    subscription.listener([
      {
        input: subscription.inputs[0]!,
        result: null,
        error: null,
        renewing: true,
      },
    ]),
  );
  expect(screen.getByText("88 B")).toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: labels.osQueueStop }),
  ).toBeEnabled();
  act(() => observer.publish(subscription, () => false));
  expect(start()).toBeDisabled();
  expect(screen.getByText(labels.osQueueUnavailable)).toBeInTheDocument();
  expect(screen.queryByText("88 B")).not.toBeInTheDocument();
  act(() => observer.publish(subscription, () => true));
  await advance(5000);
  expect(start()).toBeEnabled();
  expect(screen.getByText(labels.noQueueSample)).toBeInTheDocument();
  expect(read).toHaveBeenCalledOnce();
});

it("clears an old sample after a read error and retries only on request", async () => {
  const read = vi
    .fn<ReadQueue>()
    .mockResolvedValueOnce(sample("38"))
    .mockRejectedValueOnce({ code: "INTERNAL" })
    .mockResolvedValueOnce(sample("0"));
  mount(read);
  fireEvent.click(start());
  await advance(100);
  expect(screen.getByText("38 B")).toBeInTheDocument();
  await advance(5000);
  expect(screen.queryByText("38 B")).not.toBeInTheDocument();
  expect(screen.getByRole("alert")).toHaveTextContent(
    labels.failure("INTERNAL"),
  );
  expect(start()).toBeEnabled();
  expect(read).toHaveBeenCalledTimes(2);
  fireEvent.click(start());
  await advance(1);
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect(screen.getByText(labels.osQueueEmpty)).toBeInTheDocument();
});

it("retires a pending observation on epoch change or capability loss", async () => {
  let resolve!: (value: QueueStatus) => void;
  const read = vi
    .fn<ReadQueue>()
    .mockReturnValueOnce(
      new Promise<QueueStatus>((finish) => {
        resolve = finish;
      }),
    )
    .mockResolvedValue(sample("9"));
  const { rerender, props } = mount(read);
  fireEvent.click(start());
  const next = {
    ...props,
    target: { ...target, sessionEpoch: "2" },
    session: { ...session(), sessionEpoch: "2" },
  };
  rerender(<SessionControls {...next} />);
  expect(read.mock.calls[0]![1].aborted).toBe(true);
  fireEvent.click(start());
  await advance(1);
  await act(async () => resolve(sample("0")));
  expect(screen.getByText("9 B")).toBeInTheDocument();
  rerender(
    <SessionControls
      {...next}
      session={{
        ...next.session,
        capabilities: { ...next.session.capabilities, queueStatus: false },
      }}
    />,
  );
  expect(screen.queryByText(labels.osQueue)).not.toBeInTheDocument();
  await advance(5000);
  expect(read).toHaveBeenCalledTimes(2);
});
