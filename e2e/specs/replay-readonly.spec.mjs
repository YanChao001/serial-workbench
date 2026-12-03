import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readdirSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { $, browser } from "@wdio/globals";
import { fileSha256 } from "../../scripts/artifact-lib.mjs";
import { virtualEchoRawProbe } from "../global-send.mjs";
import { language, navigate, ready } from "../helpers.mjs";
import { hostQuery, nativeValue } from "../settings.mjs";
import {
  nativeFilePickerPlatform,
  selectNativeFile,
} from "./native-file-picker.mjs";
import { byText, click } from "./reference-plugin.mjs";
import { openVirtual, openWorkspaceMenuItem } from "./workbench.mjs";

const replay = "//section[@aria-label='Replay']";
const button = (name) =>
  $(`${replay}//button[@aria-label=${JSON.stringify(name)}]`);
const status = (text) => byText("span[@role='status']", text, replay);
const archiveDigests = (directory) =>
  Object.fromEntries(
    readdirSync(directory)
      .sort()
      .map((name) => [name, fileSha256(join(directory, name))]),
  );

async function readonlyProbe(liveSessionId) {
  const { attachment, generation } = await nativeValue("host_attachment");
  let operationId;
  await browser.waitUntil(
    async () => {
      const result = await hostQuery("state.snapshot", "host", undefined, {
        scopeId: "host.operations",
      });
      assert.equal(result.kind, "snapshot");
      const opens = result.value.state.items.filter(
        (item) =>
          item.actionId === "replay.open" &&
          item.actorId === attachment.actorId,
      );
      if (!opens.length) return false;
      assert.equal(opens.length, 1);
      const open = opens[0];
      assert.notEqual(open.state, "failed", open.errorCode);
      if (open.state !== "succeeded") return false;
      operationId = open.operationId;
      return true;
    },
    {
      timeoutMsg: "The native replay did not produce a successful open receipt",
    },
  );
  const opened = await hostQuery("operation.get", "host", undefined, {
    operationId,
  });
  assert.equal(opened.kind, "operation");
  const result = opened.value.operation.result;
  assert.equal(result.kind, "opened");
  const { sessionId, sessionEpoch } = result.value;
  assert.notEqual(sessionId, liveSessionId);
  const target = {
    hostId: attachment.hostId,
    kind: "session",
    id: sessionId,
    sessionId,
    sessionEpoch,
  };
  const inspect = async () => {
    const reply = await nativeValue("host_raw_request", {
      generation,
      request: {
        method: "action.query",
        params: {
          protocolVersion: attachment.protocolVersion,
          hostId: attachment.hostId,
          instanceEpoch: attachment.instanceEpoch,
          actorId: attachment.actorId,
          requestId: randomUUID(),
          actionId: "replay.read",
          target,
          params: {
            sessionId,
            sessionEpoch,
            maxRecords: "1",
            maxBytes: "65536",
            inspectPlayback: true,
          },
          revealTarget: { pageId: "workbench" },
        },
      },
    });
    assert.equal(reply.ok, true, JSON.stringify(reply.error));
    assert.equal(reply.result.kind, "replay_read");
    const { records, ...playback } = reply.result.value;
    assert.deepEqual(
      records,
      [],
      "Inspecting must never consume a recording record",
    );
    return playback;
  };
  const wait = async (expected, description) => {
    let evidence;
    await browser.waitUntil(
      async () => {
        evidence = await inspect();
        return expected(evidence);
      },
      { timeoutMsg: description },
    );
    return evidence;
  };
  return { inspect, wait };
}

describe(`${nativeFilePickerPlatform} native read-only replay`, () => {
  it("controls the recorded timeline and preserves missing and unknown evidence", async () => {
    const recording = process.env.SWB_E2E_OFFLINE_RECORDING;
    assert.equal(basename(recording), "示例录制");
    const archive = archiveDigests(recording);
    assert.ok(Object.keys(archive).length >= 2);

    await ready();
    await language("en");
    await navigate("/");
    await openVirtual();
    const { read: readLive, session: live } = await virtualEchoRawProbe();
    const picker = await selectNativeFile(
      await openWorkspaceMenuItem("Open replay"),
      "Folder",
      recording,
    );
    assert.ok(picker.returnedFocus && !picker.openedNext);
    await $(replay).waitForDisplayed();

    const { inspect, wait } = await readonlyProbe(live.sessionId);
    const initial = await inspect();
    assert.equal(initial.nextRecord, "1");
    assert.deepEqual(await inspect(), initial);

    const step = button("Step one record");
    await click(step);
    const singleStep = await wait(
      (state) => state.nextRecord === "2" && state.playback.paused,
      "A single step must pause on the next record",
    );
    await status("Paused").waitForDisplayed();

    const options = button("Playback options");
    const speed = () =>
      $(
        "//button[@role='combobox'][@id=//label[normalize-space()='Replay speed']/@for]",
      );
    const chooseSpeed = async (label) => {
      await click(speed());
      await click(byText("*[@role='option']", label));
    };
    await click(options);
    await chooseSpeed("200%");
    const timed = await wait(
      ({ playback }) =>
        playback.rate.kind === "timed" &&
        playback.rate.speedPercent === 200 &&
        playback.paused,
      "The Host did not apply the chosen timed speed",
    );
    const breakpoint = $(
      "//input[@id=//label[normalize-space()='Breakpoint record']/@for]",
    );
    await breakpoint.waitForEnabled();
    await breakpoint.setValue("3");
    await click(byText("button", "Set breakpoint"));
    await wait(
      ({ playback }) => playback.breakpointRecord === "3",
      "The Host did not set the breakpoint",
    );
    await click(options);
    await speed().waitForDisplayed({ reverse: true });

    await click(button("Resume replay"));
    await status("Next record 2").waitForDisplayed();
    let stopped;
    await browser.waitUntil(
      async () => {
        stopped = await inspect();
        if (stopped.playback.breakpointHit) return true;
        await click(button("Read replay"));
        return false;
      },
      { timeoutMsg: "Timed playback did not stop at record 3" },
    );
    assert.equal(stopped.nextRecord, "3");
    assert.ok(stopped.playback.paused);
    await status("Breakpoint reached 3").waitForDisplayed();

    await click(options);
    await click(byText("button", "Clear breakpoint"));
    await wait(
      ({ playback }) => !playback.breakpointRecord && !playback.breakpointHit,
      "The breakpoint remained armed after clearing it",
    );
    await chooseSpeed("Fastest");
    const fastest = await wait(
      ({ playback }) => playback.rate.kind === "fastest" && playback.paused,
      "The Host did not switch to fastest playback",
    );
    await click(options);
    await speed().waitForDisplayed({ reverse: true });

    const seek = async (record, previousGeneration) => {
      const input = $(`${replay}//input[@aria-label='Seek to record']`);
      await input.waitForEnabled();
      await input.setValue(record);
      await click(button("Seek to record"));
      return wait(
        (state) =>
          state.nextRecord === record &&
          state.playback.paused &&
          state.readerGeneration !== previousGeneration,
        `Seek did not create a paused reader position at record ${record}`,
      );
    };

    const unknown = await seek("6", stopped.readerGeneration);
    await click(step);
    await wait(
      ({ nextRecord }) => nextRecord === "7",
      "The unknown TX record was not stepped",
    );
    const details = button("View details");
    await click(details);
    const receipt = () => $("//textarea[@aria-label='Receipt']");
    await receipt().waitForDisplayed();
    const settlement = JSON.parse(await receipt().getValue());
    assert.deepEqual(settlement, {
      recordOrdinal: "6",
      hostId: "fixture-host",
      instanceEpoch: "9007199254740993",
      operationId: "fixture-owner",
      sessionId: "fixture-session",
      sessionEpoch: "7",
      outcome: "unknown",
      backendErrorCode: "FIXTURE_UNCERTAIN",
    });
    await click(details);
    await receipt().waitForDisplayed({ reverse: true });

    const gap = await seek("9", unknown.readerGeneration);
    await click(step);
    await wait(
      ({ nextRecord }) => nextRecord === "10",
      "The gap record was not stepped",
    );
    const receive = () => $(`${replay}//*[@role='log']`);
    await browser.waitUntil(
      async () =>
        (await receive().getText()).includes("reader_overflow [8, 10)"),
      { timeoutMsg: "The recorded gap was not visible in the receive view" },
    );
    await click(button("Resume replay"));
    await click(button("Read replay"));
    await status("End reached").waitForDisplayed();
    const end = await inspect();
    assert.equal(end.nextRecord, "11");
    assert.ok(end.atEnd);
    assert.match(await receive().getText(), /TAIL/);

    const liveAfter = await readLive();
    assert.deepEqual(liveAfter.events, []);
    assert.deepEqual(archiveDigests(recording), archive);
    writeFileSync(
      join(
        process.env.STARTER_E2E_REPLAY_READONLY_DIR,
        "native-replay-readonly.json",
      ),
      JSON.stringify(
        {
          candidate: process.env.GITHUB_SHA,
          platform: nativeFilePickerPlatform,
          architecture: process.arch,
          picker,
          recording: { files: archive, preserved: true },
          playback: {
            initial,
            singleStep,
            timed,
            stopped,
            fastest,
            unknown,
            gap,
            end,
          },
          settlement,
          displayedGap: { reason: "reader_overflow", range: ["8", "10"] },
          liveRawEvents: liveAfter.events.length,
        },
        null,
        2,
      ),
      { flag: "wx" },
    );
  });
});
