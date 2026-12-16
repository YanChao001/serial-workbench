/// <reference lib="webworker" />
import {
  decodeFirmware,
  imageLimit,
  reportLimit,
  type DecodeResult,
} from "../../../packages/plugin-sdk/examples/reference-symbols/decode";

async function read(image: File, report: File): Promise<DecodeResult> {
  if (image.size > imageLimit || report.size > reportLimit)
    return { error: "size" };
  try {
    return await decodeFirmware(await image.arrayBuffer(), await report.text());
  } catch {
    return { error: "read" };
  }
}
self.onmessage = async ({
  data,
}: MessageEvent<{ image: File; report: File }>) => {
  self.postMessage(await read(data.image, data.report));
};
