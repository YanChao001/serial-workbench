import assert from "node:assert/strict";
import { join } from "node:path";
import { browser } from "@wdio/globals";
import { westonWindows } from "../weston-windows.mjs";

// GTK 可以在应用内绘制候选框，Classic UI 则由输入法进程绘制。
export async function fcitxPanel(run) {
  const app = process.env.STARTER_E2E_APP_PID;
  const daemon = process.env.SWB_E2E_FCITX_PID;
  const positions = [];
  const wayland = process.env.STARTER_E2E_PHASE === "wayland-fcitx";
  let scene;
  async function popup() {
    if (wayland) {
      scene = await run("weston-debug", "scene-graph");
      const { origin, panel } = westonWindows(scene, app);
      return panel && { origin, panel };
    }
    for (const pid of [app, daemon]) {
      let ids;
      try {
        ids = await run("xdotool", "search", "--onlyvisible", "--pid", pid);
      } catch (error) {
        if (error.code === 1 && !error.stderr) continue;
        throw error;
      }
      for (const id of ids.split(/\s+/)) {
        const props = await run(
          "xprop",
          "-id",
          id,
          "_NET_WM_WINDOW_TYPE",
          "WM_NAME",
        );
        if (
          pid === app
            ? props.includes("_NET_WM_WINDOW_TYPE_POPUP_MENU")
            : props.includes('"Fcitx5 Input Window"')
        )
          return id;
      }
    }
  }
  async function geometry(id) {
    const info = await run("xwininfo", "-id", id);
    const number = (label) =>
      Number(info.match(new RegExp(label + ":\\s+(-?\\d+)"))?.[1]);
    return {
      x: number("Absolute upper-left X"),
      y: number("Absolute upper-left Y"),
      width: number("Width"),
      height: number("Height"),
    };
  }
  await run("fcitx5-remote", "-s", "pinyin");
  await browser.waitUntil(
    async () => (await run("fcitx5-remote", "-n")) === "pinyin",
  );
  // 切换拼音时 Fcitx 也会短暂显示状态框。每次开始前先确认没有旧窗口。
  const closed = () =>
    browser.waitUntil(async () => !(await popup()), {
      timeoutMsg: "Fcitx popup remained visible outside composition",
    });
  return {
    engine: "pinyin",
    positions,
    before: closed,
    async visible() {
      let placement;
      await browser
        .waitUntil(async () => Boolean((placement = await popup())))
        .catch(async (error) => {
          console.error(
            wayland ? scene : await run("xwininfo", "-root", "-tree"),
          );
          throw error;
        });
      if (!wayland) {
        const active = await run("xdotool", "getactivewindow");
        assert.equal(await run("xdotool", "getwindowpid", active), app);
        placement = {
          origin: await geometry(active),
          panel: await geometry(placement),
        };
      }
      const { origin, panel } = placement;
      const rect = await browser.execute(() => {
        const draft = document.querySelector("textarea.workbench-draft");
        const { x, y, width, height } = draft.getBoundingClientRect();
        return {
          x,
          y,
          width,
          height,
          scale: window.devicePixelRatio,
          desktop: { width: screen.width, height: screen.height },
        };
      });
      assert.equal(rect.scale, 1);
      const draft = {
        x: origin.x + rect.x,
        y: origin.y + rect.y,
        width: rect.width,
        height: rect.height,
      };
      const position = { draft, panel, desktop: rect.desktop };
      console.log("Fcitx candidate", position);
      positions.push(position);
      await run(
        "scrot",
        join(
          process.env.STARTER_E2E_ATSPI_DIR,
          "candidate-" + positions.length + ".png",
        ),
      );
      assert.ok(panel.width > 0 && panel.height > 0);
      assert.ok(
        panel.x >= 0 &&
          panel.y >= 0 &&
          panel.x + panel.width <= rect.desktop.width &&
          panel.y + panel.height <= rect.desktop.height,
        JSON.stringify(position),
      );
      assert.ok(
        panel.x + panel.width > draft.x && panel.x < draft.x + draft.width,
      );
      // 候选框可在当前行之上或之下，保留主题边框和阴影。
      assert.ok(
        panel.y + panel.height >= draft.y - 16 &&
          panel.y <= draft.y + draft.height + 16,
      );
    },
    open: popup,
    closed,
  };
}
