const PREFIX_BYTES = 4;
const MAX_PAYLOAD_BYTES = 2048;

/** Host 写入并刷新一次长度前缀帧，随后继续服务，不能等待 stdout 结束。 */
export async function readHostStartupHandoff(stdout, description) {
  const frame = Buffer.alloc(PREFIX_BYTES + MAX_PAYLOAD_BYTES);
  let received = 0;
  for await (const chunk of stdout) {
    if (chunk.length > frame.length - received)
      throw new Error(`${description} exceeded its size limit`);
    frame.set(chunk, received);
    received += chunk.length;
    if (received < PREFIX_BYTES) continue;

    const length = frame.readUInt32BE();
    if (length === 0 || length > MAX_PAYLOAD_BYTES)
      throw new Error(`Invalid ${description} size`);
    const end = PREFIX_BYTES + length;
    if (received > end)
      throw new Error(`Unexpected trailing ${description} data`);
    if (received < end) continue;

    try {
      return JSON.parse(frame.toString("utf8", PREFIX_BYTES, end));
    } catch {
      // 解析错误不得把凭据原文带进验收日志。
      throw new Error(`Invalid ${description} JSON`);
    }
  }
  throw new Error(`Host exited before returning its ${description}`);
}
