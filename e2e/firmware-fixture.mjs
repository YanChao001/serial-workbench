import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  accessSync,
  constants,
  copyFileSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  unlinkSync,
} from "node:fs";
import { isAbsolute, join } from "node:path";
import { fileSha256 } from "../scripts/artifact-lib.mjs";
import {
  prepareSignedReferenceEvidence,
  readSignedReferenceFixture,
} from "./terminal-manual.mjs";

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
  recipe.platformResources = recipe.platformResources.filter(
    (resource) => resource.target === "x86_64-pc-windows-msvc",
  );
  if (style === "dfu") {
    recipe.displayName = "Signed USB DFU Fixture";
    recipe.description =
      "Exercises USB DFU write and readback on the isolated desktop.";
    const tool = recipe.platformResources.find(
      (resource) => resource.kind === "tool",
    );
    if (!tool) throw new Error("The Windows USB DFU tool is missing");
    recipe.platformResources = [{ ...tool, path: "bin/flash-probe.exe" }];
    recipe.contributes.usbDfuProbes[0].id = recipe.id + ".internal-flash";
  } else {
    recipe.displayName = "Signed OpenOCD Fixture";
    recipe.description =
      "Exercises OpenOCD write and readback on the isolated desktop.";
    recipe.contributes.openOcdProbes[0].id = recipe.id + ".stlink-v2-1";
  }
  return recipe;
}

function signFixture(
  root,
  signer,
  { module, seed, descriptor, archive, source, probe },
) {
  return JSON.parse(
    execFileSync(signer.path, [module, seed, archive, source, "e2e-key"], {
      cwd: root,
      windowsHide: true,
      timeout: 45000,
      encoding: "utf8",
      env: {
        ...process.env,
        SWB_FIRMWARE_E2E_MANIFEST: descriptor,
        SWB_FIRMWARE_E2E_TOOL: probe,
      },
    }),
  );
}

function prepareLinuxFixtures(
  root,
  workspace,
  artifacts,
  build,
  signer,
  module,
) {
  const peer = build.referenceTools.find(
    (file) => file.name === "linux_firmware_peer",
  );
  if (!peer) throw new Error("The Linux firmware peer is missing");
  const official = JSON.parse(
    readFileSync(process.env.SWB_SIGNED_AVRDUDE_RECEIPT, "utf8"),
  );
  const officialArchive = join(workspace, "official-avrdude.zip");
  copyFileSync(process.env.SWB_SIGNED_AVRDUDE_ARCHIVE, officialArchive);
  if (fileSha256(officialArchive) !== official.archiveSha256) {
    throw new Error(
      "The Linux AVRDUDE archive differs from its signing receipt",
    );
  }
  const avrdude = JSON.parse(
    readFileSync(
      join(
        root,
        "packages/plugin-sdk/examples/reference-avrdude/manifest.json",
      ),
      "utf8",
    ),
  );

  const manifest = firmwareRecipeManifest("hex", false, workspace);
  Object.assign(manifest.platformResources[0], {
    target: build.target,
    path: "bin/flash-probe",
  });
  const recipe = manifest.contributes.toolRecipes[0];
  delete recipe.configuration;
  Object.assign(recipe, {
    sectorSize: 256,
    probeArguments: ["identify"],
    probeOutputLine: "fixture version 1.0.0",
    writeArguments: [
      { kind: "literal", value: "program" },
      { kind: "serialPort" },
      { kind: "offsetHex" },
      { kind: "firmwareFile", prefix: "image=", suffix: "" },
    ],
    progress: { kind: "percent", prefix: "Programmed " },
    verifiedOutputLine: "Fixture readback verified",
  });
  const probe = join(workspace, "linux-serial-probe");
  execFileSync(
    "rustc",
    [
      "--edition=2024",
      "--target",
      build.target,
      "-C",
      "strip=symbols",
      "-o",
      probe,
      join(root, "crates/host/tests/support/linux_serial_probe.rs"),
    ],
    { cwd: root, timeout: 120000 },
  );
  const seed = join(workspace, "seed-linux-firmware");
  const descriptor = join(workspace, "raw-firmware-manifest.json");
  const archive = join(workspace, "raw-firmware.zip");
  writeFileSync(descriptor, JSON.stringify(manifest), { flag: "wx" });
  writeFileSync(seed, randomBytes(32), { flag: "wx", mode: 0o600 });
  try {
    const raw = signFixture(root, signer, {
      module,
      seed,
      descriptor,
      archive,
      source: "firmware-e2e-raw-linux",
      probe,
    });
    writeFileSync(
      join(workspace, "firmware-raw.bin"),
      "SWB linux signed tool fixture",
      { flag: "wx" },
    );
    writeFileSync(
      join(workspace, "firmware-optiboot.bin"),
      Buffer.from(Array.from({ length: 256 }, (_, index) => index)),
      { flag: "wx" },
    );
    writeFileSync(
      join(artifacts, "firmware-inputs.json"),
      JSON.stringify(
        {
          peer: peer.path,
          avrdude: {
            archive: officialArchive,
            archiveSha256: official.archiveSha256,
            approval: official.sourceApproval,
            packageId: avrdude.id,
            name: avrdude.displayName,
            version: avrdude.version,
            toolVersion: avrdude.platformResources.find(
              ({ kind }) => kind === "tool",
            ).version,
          },
          raw: {
            archive,
            archiveSha256: raw.archiveSha256,
            approval: raw.sourceApproval,
            packageId: manifest.id,
            name: manifest.displayName,
            version: manifest.version,
          },
        },
        null,
        2,
      ),
      { flag: "wx" },
    );
  } finally {
    unlinkSync(seed);
  }
}

const linuxUsbFirmwareFixtures = {
  openocd: {
    reference: "openocd",
    signingPrefix: "SWB_SIGNED_OPENOCD",
    fileName: "openocd-firmware.bin",
    byteLength: 257,
  },
  dfu: {
    reference: "dfu-util",
    signingPrefix: "SWB_SIGNED_DFU_UTIL",
    fileName: "usb-dfu.bin",
    byteLength: 16_387,
  },
};

export function prepareLinuxUsbFirmwareFixture(
  root,
  workspace,
  artifacts,
  kind,
) {
  const { reference, signingPrefix, fileName, byteLength } =
    linuxUsbFirmwareFixtures[kind];
  const fixture = readSignedReferenceFixture(
    process.env[`${signingPrefix}_RECEIPT`],
    reference,
  );
  if (fixture.archive !== process.env[`${signingPrefix}_ARCHIVE`])
    throw new Error(
      `The Linux ${reference} archive differs from its signing receipt.`,
    );
  const { archive, archiveSha256 } = prepareSignedReferenceEvidence(
    fixture,
    workspace,
    reference,
  );
  const manifest = JSON.parse(
    readFileSync(
      join(
        root,
        `packages/plugin-sdk/examples/reference-${reference}/manifest.json`,
      ),
      "utf8",
    ),
  );
  const tool = manifest.platformResources.find(
    ({ id, kind, target }) =>
      id === reference &&
      kind === "tool" &&
      target === "x86_64-unknown-linux-gnu",
  );
  if (!tool)
    throw new Error(`The Linux ${reference} tool resource is missing.`);
  const input = join(workspace, fileName);
  writeFileSync(
    input,
    Buffer.from(Array.from({ length: byteLength }, (_, index) => index % 251)),
    { flag: "wx" },
  );
  writeFileSync(
    join(artifacts, "firmware-inputs.json"),
    JSON.stringify(
      {
        [kind]: {
          archive,
          archiveSha256,
          approval: fixture.sourceApproval,
          packageId: manifest.id,
          name: manifest.displayName,
          version: manifest.version,
          toolVersion: tool.version,
          input,
        },
      },
      null,
      2,
    ),
    { flag: "wx" },
  );
}

function prepareMacosFixtures(root, workspace, artifacts, build, env) {
  const peer = build.referenceTools.find(
    (file) => file.name === "macos_firmware_peer",
  );
  if (!peer) throw new Error("The owned macOS firmware peer is missing");
  const images = [
    { name: "avrdude", byteLength: 256, pageSize: 128, eraseEnd: 256 },
    { name: "bossac", byteLength: 377, pageSize: 256, eraseEnd: 524288 },
  ];
  // 对端按环境变量是否存在等待第七例，不能只准备工具或只启动仿真器。
  const esptool = [
    env.SWB_ESP32_QEMU_STUB,
    env.SWB_SIGNED_ESPTOOL_ARCHIVE,
    env.SWB_SIGNED_ESPTOOL_RECEIPT,
  ];
  if (esptool.some((path) => path !== undefined)) {
    if (!esptool.every((path) => path && isAbsolute(path)))
      throw new Error(
        "Set SWB_ESP32_QEMU_STUB, SWB_SIGNED_ESPTOOL_ARCHIVE and SWB_SIGNED_ESPTOOL_RECEIPT together using absolute paths.",
      );
    accessSync(env.SWB_ESP32_QEMU_STUB, constants.X_OK);
    images.push({
      name: "esptool",
      byteLength: 4099,
      pageSize: 4096,
      eraseStart: 0x10000,
      eraseEnd: 0x12000,
    });
  }
  const directory = join(artifacts, "macos-serial-peer");
  mkdirSync(directory, { mode: 0o700 });
  const inputs = {};
  for (const { name, byteLength, ...geometry } of images) {
    const prefix = `SWB_SIGNED_${name.toUpperCase()}`;
    const fixture = readSignedReferenceFixture(env[prefix + "_RECEIPT"], name);
    if (fixture.archive !== env[prefix + "_ARCHIVE"])
      throw new Error(
        `The macOS ${name} archive differs from its signing receipt`,
      );
    const signed = prepareSignedReferenceEvidence(fixture, workspace, name);
    const reference = name === "esptool" ? "esptool/macos" : name;
    const manifest = JSON.parse(
      readFileSync(
        join(
          root,
          `packages/plugin-sdk/examples/reference-${reference}/manifest.json`,
        ),
        "utf8",
      ),
    );
    // AVRDUDE 在签名时将通用清单中的工具重定向到当前目标。
    const tool = manifest.platformResources.find(
      ({ id, kind, target }) =>
        id === name &&
        kind === "tool" &&
        (name === "avrdude" || target === build.target),
    );
    if (!tool)
      throw new Error(
        `The ${name} reference tool is missing for ${build.target}`,
      );
    const input = join(workspace, `firmware-${name}.bin`);
    const image = Buffer.from(
      Array.from({ length: byteLength }, (_, index) =>
        name === "avrdude" ? index : index % 251,
      ),
    );
    writeFileSync(input, image, { flag: "wx" });
    writeFileSync(join(artifacts, `firmware-${name}.bin`), image, {
      flag: "wx",
    });
    inputs[name] = {
      archive: signed.archive,
      archiveSha256: signed.archiveSha256,
      approval: fixture.sourceApproval,
      packageId: manifest.id,
      name: manifest.displayName,
      version: manifest.version,
      toolVersion: tool.version,
      input,
      inputSha256: fileSha256(input),
      ...geometry,
    };
  }
  return { peer, directory, inputs };
}

export function prepareFirmwareFixtures(
  root,
  workspace,
  artifacts,
  build,
  macosEnv = process.env,
) {
  if (build.target.endsWith("-apple-darwin")) {
    return prepareMacosFixtures(root, workspace, artifacts, build, macosEnv);
  }
  const signer = build.referenceTools.find(
    (file) => file.name === "sign_firmware_e2e",
  );
  if (!signer) throw new Error("The firmware fixture signer is missing");
  const binary = join(workspace, "firmware-main.mjs");
  writeFileSync(binary, "export function register() { return () => {}; }\n", {
    flag: "wx",
  });
  if (build.target === "x86_64-unknown-linux-gnu") {
    return prepareLinuxFixtures(
      root,
      workspace,
      artifacts,
      build,
      signer,
      binary,
    );
  }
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
        const signed = signFixture(root, signer, {
          module: binary,
          seed,
          descriptor,
          archive,
          source,
          probe,
        });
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
