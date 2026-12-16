import { expect, type Page } from "@playwright/test";
import { spawn } from "node:child_process";

// Use an unnamed buffer, no user configuration or history and no swap file.
export function startVim(
  page: Page,
  cols: string,
  rows: string,
  feed: (text: string) => Promise<void>,
) {
  const peer = spawn(
    process.platform === "win32"
      ? "C:/Program Files/Git/usr/bin/vim.exe"
      : "vim",
    [
      "-N",
      "-u",
      "NONE",
      "-i",
      "NONE",
      "-n",
      "-X",
      "--not-a-term",
      "--noplugin",
      "-T",
      "xterm-256color",
      "-c",
      "set shortmess+=I noswapfile nomodeline noruler laststatus=0 noshowmode ttymouse=sgr mouse=a t_RV= t_u7= t_RF= t_RB=",
      "-c",
      "call setline(1, map(range(1,80), '\"SWB-\".v:val'))",
      "-c",
      "redraw!",
    ],
    {
      windowsHide: true,
      timeout: 25000,
      env: {
        ...process.env,
        TERM: "xterm-256color",
        LINES: rows,
        COLUMNS: cols,
      },
    },
  );
  return connectPeer(page, peer, feed);
}

export function startResizableVim(
  page: Page,
  feed: (text: string) => Promise<void>,
) {
  const peer = spawn(
    "python3",
    ["-I", "-B", "scripts/fixtures/ansi-size-peer.py", "--vim"],
    {
      timeout: 25000,
      env: {
        PATH: process.env.PATH,
        TERM: "xterm-256color",
        LC_ALL: "C.UTF-8",
      },
    },
  );
  return connectPeer(page, peer, feed);
}

export function startCurses(
  page: Page,
  application: "htop" | "menuconfig",
  cwd: string,
  cols: string,
  rows: string,
  feed: (text: string) => Promise<void>,
) {
  // Keep the PTY and all application state inside the isolated Linux test.
  const command =
    application === "htop" ? "exec htop -p $$" : "exec kconfig-mconf Kconfig";
  const peer = spawn(
    "script",
    ["-qefc", 'stty rows "$LINES" cols "$COLUMNS" && ' + command, "/dev/null"],
    {
      cwd,
      timeout: 20000,
      env: {
        PATH: process.env.PATH,
        SHELL: "/bin/sh",
        HOME: cwd,
        LC_ALL: "C.UTF-8",
        TERM: "xterm-256color",
        LINES: rows,
        COLUMNS: cols,
      },
    },
  );
  return connectPeer(page, peer, feed);
}

function connectPeer(
  page: Page,
  peer: import("node:child_process").ChildProcessWithoutNullStreams,
  feed: (text: string) => Promise<void>,
) {
  let error = "",
    pending = "",
    output = "";
  peer.stdout.setEncoding("utf8").on("data", (text: string) => {
    pending += text;
  });
  peer.stderr.setEncoding("utf8").on("data", (text: string) => {
    error += text;
  });
  peer.on("error", (e) => {
    error += e.message;
  });
  peer.stdin.on("error", (e) => {
    error += e.message;
  });
  const closed = new Promise<number | null>((resolve) =>
    peer.on("close", resolve),
  );

  async function receive() {
    if (error) throw new Error(error);
    if (!pending) return;
    const text = pending;
    pending = "";
    output += text;
    await feed(text);
  }
  const sent = async () =>
    Buffer.concat(
      (await page.evaluate(() => window.workbenchFixture.sentBytes)).map(
        (chunk) => Buffer.from(chunk, "base64"),
      ),
    );
  let consumed = 0;
  async function forward(
    expected:
      | "\x1b[<0;1;3M\x1b[<0;1;3m"
      | "rZ"
      | "G"
      | ":qa!\r"
      | `\x1b[8;${number};${number}t`
      | "h"
      | " "
      | "q"
      | "y"
      | "\x1b\x1b"
      | "\r",
  ) {
    // Only the exact expected keyboard or mouse bytes may reach the application.
    await expect
      .poll(async () => (await sent()).subarray(consumed))
      .toEqual(Buffer.from(expected));
    const bytes = await sent();
    const input = bytes.subarray(consumed);
    expect(input).toEqual(Buffer.from(expected));
    consumed = bytes.length;
    peer.stdin.write(input);
  }
  return {
    receive,
    forward,
    get output() {
      return output;
    },
    async finish() {
      expect(await closed, error).toBe(0);
      await receive();
      expect((await sent()).length).toBe(consumed);
    },
    async dispose() {
      if (peer.exitCode === null && peer.signalCode === null) peer.kill();
      await closed;
    },
  };
}
