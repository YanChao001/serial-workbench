/// <reference lib="webworker" />
import {
  decodeFirmware,
  imageLimit,
  reportLimit,
  type DecodeResult,
} from "@serial-workbench/plugin-sdk/firmware-symbols";

async function read(image: File, report: File): Promise<DecodeResult> {
  if (image.size > imageLimit || report.size > reportLimit)
    return { error: "size" };
  try {
    return await decodeFirmware(image, await report.text());
  } catch {
    return { error: "read" };
  }
}
self.onmessage = async ({
  data,
}: MessageEvent<{ image: File; report: File }>) => {
  self.postMessage(await read(data.image, data.report));
};
