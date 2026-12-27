import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { en } from "@/i18n/en";
import { createTranslator } from "@/i18n/translate";
import { I18nContext } from "@/providers/i18n-context";
import type { HostContextValue } from "@/providers/host-context";
import { CredentialSendControl } from "./credential-send-control";
import { operation } from "./test-fixtures";

afterEach(cleanup);
const button = (name: string) => screen.getByRole("button", { name });
function setup() {
  let release!: () => void;
  const paused = new Promise<void>((resolve) => {
    release = resolve;
  });
  const save = vi.fn<NonNullable<HostContextValue["credential"]>["save"]>(
    async () => {
      await paused;
      return { hostId: "host", slot: "test", referenceId: "test" };
    },
  );
  const send = vi.fn<NonNullable<HostContextValue["credential"]>["send"]>(
    async () => {
      await paused;
      return operation("send");
    },
  );
  const wait = vi.fn<HostContextValue["waitForOperation"]>();
  const renderFor = (epoch: string, revision: string) => (
    <I18nContext value={{ language: "en", t: createTranslator(en) }}>
      <CredentialSendControl
        key={epoch}
        destination={{
          port: "TEST",
          target: { ...operation().target, sessionEpoch: epoch },
          revision: "1",
          configurationRevision: revision,
        }}
        credential={{
          save,
          send,
          pending: () => undefined,
          lookup: vi.fn(),
          retry: vi.fn(),
          receipt: (_intent, operation, signal) =>
            wait(operation, signal, "terminal"),
        }}
      />
    </I18nContext>
  );
  const view = render(renderFor("1", "1"));
  const open = () => fireEvent.click(button(en["credential.title"]));
  open();
  fireEvent.change(screen.getByLabelText(en["credential.name"]), {
    target: { value: "test" },
  });
  return {
    save,
    send,
    wait,
    open,
    release,
    change: (epoch: string, revision: string) =>
      view.rerender(renderFor(epoch, revision)),
  };
}

it("blocks confirmation after a configuration change and ignores an old session admission", async () => {
  const { change, send, wait, open, release } = setup();
  fireEvent.click(button(en["credential.review"]));
  change("1", "2");
  expect(screen.getByRole("alert")).toHaveTextContent(
    en["credential.scopeChanged"],
  );
  expect(button(en["credential.confirm"])).toBeDisabled();
  fireEvent.click(button(en["credential.confirm"]));
  expect(send).not.toHaveBeenCalled();
  fireEvent.click(button(en["credential.back"]));
  fireEvent.click(button(en["credential.review"]));
  fireEvent.click(button(en["credential.confirm"]));
  expect(send).toHaveBeenCalledTimes(1);
  const [intent, signal] = send.mock.calls[0]!;
  expect(intent.params.configurationRevision).toBe("2");
  change("2", "1");
  expect(signal.aborted).toBe(true);
  open();
  await act(async () => release());
  expect(wait).not.toHaveBeenCalled();
  expect(screen.queryByRole("status")).toBeNull();
  expect(screen.getByLabelText(en["credential.name"])).toHaveValue("");
});

it("clears the masked input immediately and keeps a late save out of a replacement session", async () => {
  const { change, save, send, open, release } = setup();
  fireEvent.click(button(en["credential.create"]));
  const input = screen.getByLabelText(en["credential.hex"]);
  fireEvent.change(input, { target: { value: "AA" } });
  fireEvent.click(button(en["credential.save"]));
  expect(input).toHaveValue("");
  expect(save).toHaveBeenCalledTimes(1);
  change("2", "1");
  expect(save.mock.calls[0]![1].aborted).toBe(true);
  open();
  await act(async () => release());
  expect(screen.queryByText(en["credential.saved"])).toBeNull();
  expect(screen.getByLabelText(en["credential.name"])).toHaveValue("");
  expect(send).not.toHaveBeenCalled();
});
