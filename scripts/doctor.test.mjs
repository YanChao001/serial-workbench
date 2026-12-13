import assert from "node:assert/strict";
import { join, resolve } from "node:path";
import { guardRustDisk, rustDiskCheck } from "./rust-disk.mjs";
import test from "node:test";
import { diagnose, supportsNode } from "./doctor-lib.mjs";

test("Node engine ranges honor minimum patch and supported major releases", () => {
  const range = "^22.22.2 || ^24.15.0 || >=26.0.0";
  for (const version of ["v22.22.2", "24.15.0", "v26.0.1", "v28.0.0"])
    assert.equal(supportsNode(version, range), true);
  for (const version of ["v22.22.1", "v23.2.0", "v24.14.0", "v25.0.0"])
    assert.equal(supportsNode(version, range), false);
});

function options(overrides = {}) {
  return {
    platform: "win32",
    statfs: () => ({ bsize: 1024 ** 3, bavail: 25 }),
    env: {},
    nodeVersion: "v22.22.2",
    exists: () => true,
    read(path) {
      return path.endsWith("package.json")
        ? JSON.stringify({
            engines: { node: "^22.22.2" },
            packageManager: "pnpm@12.14.0",
          })
        : '[toolchain]\nchannel = "1.99.1"';
    },
    probe(command, args) {
      if (/pnpm/.test(command) || args.includes("pnpm"))
        return { ok: true, output: "12.14.0" };
      if (/rustc/.test(command))
        return { ok: true, output: "rustc 1.99.1 (hash date)" };
      if (/cargo/.test(command))
        return { ok: true, output: "cargo 1.99.1 (hash date)" };
      if (/vswhere/.test(command))
        return { ok: true, output: "C:\\BuildTools" };
      if (/powershell/.test(command))
        return { ok: true, output: '{"sdk":true,"webview":["150.0.1.2"]}' };
      return { ok: true, output: "git version 2.50.0" };
    },
    ...overrides,
  };
}

test("disk-only diagnosis resolves the configured target without reading tools or creating directories", () => {
  const root = resolve("project");
  const existing = join(root, "external disk");
  const target = join(existing, "new", "cache");
  const checked = [];
  const report = diagnose(root, {
    diskOnly: true,
    env: {
      CARGO_TARGET_DIR: "external disk/new/cache",
      CARGO_BUILD_TARGET_DIR: "old",
    },
    read: () => assert.fail("no project files needed"),
    probe: () => assert.fail("no external commands"),
    statfs(path) {
      checked.push(path);
      if (path !== existing)
        throw Object.assign(new Error("missing"), { code: "ENOENT" });
      return { bsize: 4096, bavail: 3 * 1024 ** 2, bfree: 20 * 1024 ** 2 };
    },
  });
  assert.deepEqual(checked, [target, join(existing, "new"), existing]);
  assert.equal(report.ok, true);
  assert.equal(report.checks.length, 1);
  assert.equal(report.checks[0].status, "warning");
  assert.ok(report.checks[0].detail.includes(target));
  assert.match(report.checks[0].detail, /12 GiB/);
});

test("target disk reserve uses available bytes at the exact warning and stop boundaries", () => {
  const target = resolve("project", "src-tauri", "target");
  const blocks = 1024 ** 2 / 4;
  for (const [bavail, status] of [
    [20 * blocks, "ok"],
    [20 * blocks - 1, "warning"],
    [5 * blocks, "warning"],
    [5 * blocks - 1, "error"],
    [0, "error"],
  ]) {
    const report = diagnose(
      "project",
      options({ statfs: () => ({ bsize: 4096, bavail }) }),
    );
    const disk = report.checks.find((item) => item.name === "Rust target");
    assert.ok(disk.detail.includes(target));
    assert.equal(disk.status, status);
    assert.equal(report.ok, status !== "error");
  }
});

test("disk probe failures warn and never fall back to a different volume or block a build", (t) => {
  const denied = () => {
    throw Object.assign(new Error("denied"), { code: "EACCES" });
  };
  assert.equal(rustDiskCheck(resolve("cache"), denied).status, "warning");
  const messages = [];
  t.mock.method(console, "warn", (message) => messages.push(message));
  guardRustDisk(() => resolve("cache"), denied);
  guardRustDisk(() => {
    throw new Error("no metadata");
  });
  guardRustDisk(
    () => resolve("cache"),
    () => ({ bsize: 1024 ** 3, bavail: 19 }),
  );
  guardRustDisk(
    () => resolve("cache"),
    () => ({ bsize: 1024 ** 3, bavail: 20 }),
  );
  assert.equal(messages.length, 3);
  assert.match(messages[0], /EACCES/);
  assert.match(messages[1], /no metadata/);
  assert.match(messages[2], /20 GiB/);
});

test("Windows readiness requires actual compiler, SDK and runtime probes", () => {
  const ready = diagnose(join("project"), options());
  assert.equal(ready.ok, true);
  const absent = diagnose(
    join("project"),
    options({ probe: () => ({ ok: false, output: "" }) }),
  );
  assert.equal(absent.ok, false);
  for (const name of [
    "pnpm",
    "rustc",
    "cargo",
    "MSVC C++ 工具",
    "Windows SDK",
    "WebView2 Runtime",
  ]) {
    const item = absent.checks.find((check) => check.name === name);
    assert.equal(item.status, "error");
    assert.ok(item.remedy);
  }
});

test("Windows probes the pnpm selected by the parent process directly", () => {
  const root = "project";
  const executable = "C:/Local Store/pnpm/12.14.0/pnpm.exe";
  const fallback = options();
  const report = diagnose(
    root,
    options({
      env: { npm_execpath: executable },
      probe(command, args, opts) {
        if (command === "cmd.exe") return { ok: true, output: "12.13.0" };
        if (command === executable) {
          assert.deepEqual(args, ["--version"]);
          assert.equal(opts.cwd, root);
          assert.equal(
            opts.env.npm_config_manage_package_manager_versions,
            "false",
          );
        }
        return fallback.probe(command, args);
      },
    }),
  );
  assert.equal(report.checks.find((item) => item.name === "pnpm").status, "ok");
});

test("headless Linux is a warning while missing libraries remain errors", () => {
  const report = diagnose("project", options({ platform: "linux", env: {} }));
  assert.equal(report.ok, true);
  assert.equal(
    report.checks.find((item) => item.name === "桌面会话").status,
    "warning",
  );
  const missing = diagnose(
    "project",
    options({ platform: "linux", probe: () => ({ ok: false, output: "" }) }),
  );
  assert.equal(
    missing.checks.find((item) => item.name === "webkit2gtk-4.1").status,
    "error",
  );
});

test("Linux accepts the supported legacy AppIndicator development package", () => {
  const initial = options();
  const report = diagnose(
    "project",
    options({
      platform: "linux",
      probe(command, args) {
        if (args.includes("ayatana-appindicator3-0.1"))
          return { ok: false, output: "missing" };
        if (args.includes("appindicator3-0.1"))
          return { ok: true, output: "12.10.1" };
        return initial.probe(command, args);
      },
    }),
  );
  assert.equal(report.ok, true);
  assert.equal(
    report.checks.find((item) => item.name.includes("appindicator3")).detail,
    "12.10.1",
  );
});
