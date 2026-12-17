import assert from "node:assert/strict";

// 提取阶段由 PowerShell 校验发布者，暂存阶段独立核对输入安装包及构建来源。
export function verifyWebviewReceipt(
  receipt,
  { source, target, installerSha256 },
) {
  assert.match(source, /^[0-9a-f]{40}$/);
  assert.equal(receipt.source, source);
  assert.equal(receipt.target, target);
  assert.match(installerSha256, /^[0-9a-f]{64}$/);
  assert.equal(receipt.installerSha256.toLowerCase(), installerSha256);
  assert.deepEqual(receipt.webviewInstallMode, {
    type: "offlineInstaller",
    silent: true,
  });
  assert.equal(receipt.file, "MicrosoftEdgeWebView2RuntimeInstaller.exe");
  assert.match(receipt.version, /\S/);
  assert.ok(Number.isSafeInteger(receipt.sizeBytes) && receipt.sizeBytes > 0);
  assert.match(receipt.sha256, /^[0-9a-f]{64}$/i);
  return {
    webviewInstallerVersion: receipt.version,
    webviewInstallerSha256: receipt.sha256.toLowerCase(),
  };
}
