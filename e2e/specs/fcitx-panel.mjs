import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { browser } from "@wdio/globals";
import { westonWindows } from "../weston-windows.mjs";

// GTK 可以在应用内绘制候选框，Classic UI 则由输入法进程绘制。
export async function fcitxPanel(run, state) {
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
  if (process.env.STARTER_E2E_PHASE === "sway-fcitx")
    return nativeComposition(state, run);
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

// 合成器模式只验证协议传递的光标矩形。候选窗口的显示位置另由 Weston 场景核对。
function nativeComposition(state, run) {
  const trace = () => readFileSync(process.env.SWB_E2E_TEXT_INPUT, "utf8");
  const open = async () => (await state()).active;
  const closed = () => browser.waitUntil(async () => !(await open()));
  const cursors = [];
  let offset;
  return {
    engine: "pinyin",
    cursors,
    open,
    closed,
    async before() {
      await closed();
      offset = trace().length;
    },
    async visible() {
      await browser
        .waitUntil(async () => {
          const events = trace().slice(offset);
          return (
            events.includes("input_method_v2 set_preedit_string") &&
            events.includes("text_input_v3 preedit_string") &&
            (await open())
          );
        })
        .catch((error) => {
          throw new Error(
            "Missing native Wayland preedit: " + trace().slice(-600),
            { cause: error },
          );
        });
      const last = trace()
        .match(/^cursor .+$/gm)
        ?.at(-1);
      assert.ok(last, "No native cursor rectangle");
      const [x, y, width, height] = last.slice(7).split(",").map(Number);
      cursors.push({ x, y, width, height });
      console.log("Wayland cursor", cursors.at(-1));
      await run(
        "scrot",
        join(
          process.env.STARTER_E2E_ATSPI_DIR,
          "preedit-" + cursors.length + ".png",
        ),
      );
    },
    verify() {
      const events = trace();
      assert.ok(events.includes("input_method_v2 commit_string"));
      assert.ok(events.includes("text_input_v3 commit_string"));
      assert.ok(cursors[2].x > cursors[1].x + 20, JSON.stringify(cursors));
    },
  };
}
