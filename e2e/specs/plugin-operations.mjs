import assert from "node:assert/strict";
import { $ } from "@wdio/globals";
import { hostQuery, nativeValue } from "../settings.mjs";
import { click } from "./reference-plugin.mjs";
import { restartOwnedHost } from "./workbench.mjs";

export async function targetOperations(actionId, target) {
  const snapshot = await hostQuery("state.snapshot", "host", undefined, {
    scopeId: "host.operations",
  });
  assert.equal(snapshot.kind, "snapshot");
  return snapshot.value.state.items.filter(
    (item) =>
      item.actionId === actionId &&
      item.target.kind === target.kind &&
      item.target.id === target.id &&
      item.target.hostId === target.hostId,
  );
}

export async function restartPluginHost() {
  const { attachment: previous } = await nativeValue("host_attachment");
  // 重启隔离 Host，清理共享 Node 的旧模块引用，沿用原 profile 和已验证二进制。
  const restarted = await restartOwnedHost();
  assert.equal(restarted.hostId, previous.hostId);
  assert.ok(BigInt(restarted.instanceEpoch) > BigInt(previous.instanceEpoch));
  const retry = $("button[aria-label='Retry local service connection']");
  await click(retry);
  await retry.waitForExist({ reverse: true });
  const { attachment } = await nativeValue("host_attachment");
  assert.equal(attachment.instanceEpoch, restarted.instanceEpoch);
  assert.equal(attachment.hostId, previous.hostId);
  return restarted;
}
