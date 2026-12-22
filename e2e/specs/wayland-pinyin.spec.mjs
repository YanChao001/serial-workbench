import { checkVirtualPinyin } from "./linux-pinyin.mjs";

describe("Wayland GTK and IBus", () => {
  it(
    "sends the Echo draft only after Pinyin composition ends",
    checkVirtualPinyin,
  );
});
