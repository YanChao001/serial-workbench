import type { NodeRuntimePlatform } from "./generated/bindings";

export type Platform = "macos" | "windows" | "linux" | "web";

export const hostPlatforms = {
  win32: "windows",
  darwin: "macos",
  linux: "linux",
} as const satisfies Record<NodeRuntimePlatform, Exclude<Platform, "web">>;

/** 浏览器标识只用于本机界面布局，不能确定设备所在系统。 */
export function getPlatform(): Platform {
  const ua = navigator.userAgent;
  if (/Macintosh|Mac OS X/i.test(ua)) return "macos";
  if (/Windows/i.test(ua)) return "windows";
  if (/Linux/i.test(ua)) return "linux";
  return "web";
}

export function isMacOS() {
  return getPlatform() === "macos";
}
