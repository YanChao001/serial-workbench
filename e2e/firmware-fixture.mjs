import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { fileSha256 } from "../scripts/artifact-lib.mjs";

export function firmwareRecipeManifest(style, next, workspace) {
  const hex = style === "hex";
  const id = "swb.test.firmware-" + style;
  const command = "flash-" + style;
  const version = next ? "2.0.0" : "1.0.0";
  const writeArguments = [
    { kind: "literal", value: command },
    { kind: "serialPort" },
  ];
  if (hex) writeArguments.push({ kind: "offsetHex" });
  writeArguments.push({
    kind: "firmwareFile",
    prefix: hex ? "" : "image=",
    suffix: "",
  });
  return {
    schemaVersion: "0.1",
    id,
    version,
    displayName: hex
      ? "Signed Hex Flash Fixture"
      : "Signed Percent Flash Fixture",
    description: "Runs the isolated serial firmware acceptance fixture.",
    license: "Apache-2.0",
    notices: ["LICENSE", "NOTICE"],
    hostProtocolVersion: "0.1",
    runtimeRef: "node-26.13.0",
    main: "dist/main.mjs",
    dependencies: [],
    platformResources: [
      {
        id: command,
        target: "x86_64-pc-windows-msvc",
        path: "bin/flash-probe.exe",
        kind: "tool",
        version,
      },
    ],
    activation: ["startup"],
    permissions: {
      hostApi: [],
      executionPurposes: ["firmware-flash"],
      externalTools: [command],
    },
    contributes: {
      actions: [],
      queries: [],
      transports: [],
      parsers: [],
      views: [],
      themes: [],
      configuration: [],
      toolRecipes: [
        {
          id: id + ".single-image",
          toolId: command,
          sectorSize: hex ? 4096 : 256,
          addressLimit: 1048576,
          probeArguments: ["version-" + style + (next ? "-next" : "")],
          probeOutputLine:
            (hex ? "Hex" : "Percent") + " probe " + (next ? "2" : "1"),
          writeArguments,
          progress: {
            kind: hex ? "hexAddress" : "percent",
            prefix: hex ? "HEX written 0x" : "Flash progress ",
          },
          verifiedOutputLine: "Flash " + style + " verified",
          configuration: {
            environmentVariable: "SWB_TEST_CFGFILE",
            content: workspace,
          },
        },
      ],
    },
    dataSchemaVersion: "1",
  };
}

function usbRecipeManifest(style) {
  const recipe = JSON.parse(
    readFileSync(
      new URL(
        style === "dfu"
          ? "../packages/plugin-sdk/examples/reference-dfu-util/manifest.json"
          : "../packages/plugin-sdk/examples/reference-openocd/manifest.json",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  recipe.id = "swb.test.firmware-" + style;
  recipe.notices = ["LICENSE", "NOTICE"];
  recipe.dependencies = [];
  if (style === "dfu") {
    recipe.displayName = "Signed USB DFU Fixture";
    recipe.description =
      "Exercises USB DFU write and readback on the isolated desktop.";
    recipe.platformResources[0].path = "bin/flash-probe.exe";
    recipe.contributes.usbDfuProbes[0].id = recipe.id + ".internal-flash";
  } else {
    recipe.displayName = "Signed OpenOCD Fixture";
    recipe.description =
      "Exercises OpenOCD write and readback on the isolated desktop.";
    recipe.contributes.openOcdProbes[0].id = recipe.id + ".stlink-v2-1";
  }
  return recipe;
}

export function prepareFirmwareFixtures(root, workspace, artifacts, build) {
  const signer = build.referenceTools.find(
    (file) => file.name === "sign_firmware_e2e",
  );
  if (!signer) throw new Error("The firmware fixture signer is missing");
  const binary = join(workspace, "firmware-main.mjs");
  writeFileSync(binary, "export function register() { return () => {}; }\n", {
    flag: "wx",
  });
  writeFileSync(join(workspace, "firmware-device.lock"), "", { flag: "wx" });
  const result = {};
  const usb = {
    dfu: {
      directory: "usb-dfu-fixture",
      tool: "usb_dfu",
      environment: (control) => ({
        SWB_DFU_TEST_CONTROL: control,
        SWB_DFU_TEST_USB_PATH: "245-1.4",
      }),
    },
    openocd: {
      directory: "openocd-fixture",
      tool: "openocd",
      environment: (control) => ({ SWB_OPENOCD_TEST_CONTROL: control }),
    },
  };
  for (const style of ["hex", "percent", ...Object.keys(usb)]) {
    const fixture = Object.hasOwn(usb, style) ? usb[style] : undefined;
    const control = fixture ? join(workspace, fixture.directory) : undefined;
    if (control) mkdirSync(control);
    const probe = join(workspace, "probe-" + style + ".exe");
    execFileSync(
      "rustc",
      [
        "--edition=2024",
        "--target",
        build.target,
        ...(style === "hex" ? ["--cfg", "fixture_hex"] : []),
        "-o",
        probe,
        fixture
          ? join(
              root,
              "crates",
              "host",
              "src",
              "transmission",
              fixture.tool,
              "flash",
              "test_tool.rs",
            )
          : join(root, "e2e", "fixtures", "firmware-serial-probe.rs"),
      ],
      {
        cwd: root,
        windowsHide: true,
        timeout: 120000,
        ...(fixture && {
          env: { ...process.env, ...fixture.environment(control) },
        }),
      },
    );
    const seed = join(workspace, "seed-" + style);
    writeFileSync(seed, randomBytes(32), { flag: "wx", mode: 0o600 });
    try {
      for (const next of style === "percent" ? [false, true] : [false]) {
        const manifest = fixture
          ? usbRecipeManifest(style)
          : firmwareRecipeManifest(style, next, workspace);
        const name = style + (next ? "-next" : "");
        const descriptor = join(workspace, name + "-manifest.json");
        const archive = join(workspace, name + ".zip");
        const source = "firmware-e2e-" + style;
        writeFileSync(descriptor, JSON.stringify(manifest), { flag: "wx" });
        const signed = JSON.parse(
          execFileSync(
            signer.path,
            [binary, seed, archive, source, "e2e-key"],
            {
              cwd: root,
              windowsHide: true,
              timeout: 45000,
              encoding: "utf8",
              env: {
                ...process.env,
                SWB_FIRMWARE_E2E_MANIFEST: descriptor,
                SWB_FIRMWARE_E2E_TOOL: probe,
              },
            },
          ),
        );
        result[name] = {
          archive,
          archiveSha256: signed.archiveSha256,
          approval: signed.sourceApproval,
          target: build.target,
          probeSha256: fileSha256(probe),
          packageId: manifest.id,
          name: manifest.displayName,
          version: manifest.version,
        };
      }
    } finally {
      unlinkSync(seed);
    }
  }
  for (const [mode, file] of [
    [1, "firmware-prepared.bin"],
    [2, "firmware-fails.bin"],
    [3, "firmware-cancel.bin"],
  ]) {
    writeFileSync(
      join(workspace, file),
      Buffer.from([mode, 0x42, 0x01, 0xfe, 3, 7, 8, 9]),
      { flag: "wx" },
    );
  }
  writeFileSync(join(workspace, "usb-dfu.bin"), Buffer.alloc(47, 0x42), {
    flag: "wx",
  });
  writeFileSync(
    join(workspace, "openocd-firmware.bin"),
    Buffer.alloc(65_537, 0x73),
    {
      flag: "wx",
    },
  );
  writeFileSync(
    join(artifacts, "firmware-inputs.json"),
    JSON.stringify(result, null, 2),
    { flag: "wx" },
  );
}
