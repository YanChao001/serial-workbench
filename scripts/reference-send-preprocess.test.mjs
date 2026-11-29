import { strict as assert } from "node:assert";
import { generateKeyPairSync, randomBytes, webcrypto } from "node:crypto";
import test from "node:test";
import { inflateSync } from "node:zlib";
import { TX_MAX_BYTES } from "../packages/contracts/src/generated/types.ts";
import { validateNodePackageManifest } from "../packages/contracts/src/generated/validators.mjs";
import manifest from "../packages/plugin-sdk/examples/reference-send-preprocess/manifest.json" with { type: "json" };
import { register } from "../packages/plugin-sdk/examples/reference-send-preprocess/main.ts";

const handlers = new Map();
const dispose = register({
  queries: { register: (id, handler) => handlers.set(id, handler) },
});
const query = (name, params) =>
  handlers.get(`${manifest.id}.${name}`)({ params }).output;
const payload = Buffer.from([0, 0x41, 0xff]);
const keys = generateKeyPairSync("rsa", { modulusLength: 2048 });
const recipientPublicKey = keys.publicKey
  .export({ type: "spki", format: "der" })
  .toString("base64");

test("the manifest registers only the two bounded send preprocessing queries", () => {
  assert.equal(validateNodePackageManifest(manifest), true);
  assert.equal(typeof dispose, "function");
  assert.deepEqual(
    [...handlers.keys()],
    manifest.contributes.queries.map(({ actionId }) => actionId),
  );
  for (const entry of manifest.contributes.queries) {
    assert.deepEqual(entry.permissions, ["content.read"]);
    assert.deepEqual(entry.targetKinds, ["session"]);
    assert.equal(
      entry.inputSchema.properties.payload.maxLength,
      Math.ceil(TX_MAX_BYTES / 3) * 4,
    );
    assert.equal(
      entry.outputSchema.properties.output.maxLength,
      Math.ceil(TX_MAX_BYTES / 3) * 4,
    );
  }
  assert.deepEqual(manifest.permissions.hostApi, [
    { permissions: ["content.read"], targetKinds: ["session"] },
  ]);
  assert.deepEqual(manifest.permissions.externalTools, []);
  assert.deepEqual(manifest.contributes.actions, []);
});

test("zlib matches the fixed serial sample and a receiver inflates the binary payload", () => {
  const output = Buffer.from(
    query("compressZlib", { payload: payload.toString("base64") }),
    "base64",
  );
  assert.equal(output.toString("hex"), "789c6370fc0f0001840141");
  assert.deepEqual(inflateSync(output), payload);
  const max = Buffer.alloc(TX_MAX_BYTES, 0x61);
  assert.deepEqual(
    inflateSync(
      Buffer.from(
        query("compressZlib", { payload: max.toString("base64") }),
        "base64",
      ),
    ),
    max,
  );
});

test("an independent Web Crypto receiver authenticates compact JWE and rejects a changed tag", async () => {
  const key = await webcrypto.subtle.importKey(
    "pkcs8",
    keys.privateKey.export({ type: "pkcs8", format: "der" }),
    { name: "RSA-OAEP", hash: "SHA-256" },
    false,
    ["decrypt"],
  );
  const encrypt = () =>
    Buffer.from(
      query("encryptJwe", {
        payload: payload.toString("base64"),
        recipientPublicKey,
      }),
      "base64",
    )
      .toString("ascii")
      .split(".");
  const parts = encrypt();
  assert.equal(parts.length, 5);
  const [header, wrappedKey, iv, ciphertext, tag] = parts;
  assert.deepEqual(JSON.parse(Buffer.from(header, "base64url")), {
    alg: "RSA-OAEP-256",
    enc: "A256GCM",
  });
  assert.notEqual(iv, encrypt()[2]);
  const unwrapped = await webcrypto.subtle.decrypt(
    "RSA-OAEP",
    key,
    Buffer.from(wrappedKey, "base64url"),
  );
  const aes = await webcrypto.subtle.importKey(
    "raw",
    unwrapped,
    "AES-GCM",
    false,
    ["decrypt"],
  );
  const input = {
    name: "AES-GCM",
    iv: Buffer.from(iv, "base64url"),
    additionalData: Buffer.from(header, "ascii"),
    tagLength: 128,
  };
  const authentication = Buffer.from(tag, "base64url");
  assert.equal(input.iv.length, 12);
  assert.equal(authentication.length, 16);
  const body = Buffer.from(ciphertext, "base64url");
  assert.deepEqual(
    Buffer.from(
      await webcrypto.subtle.decrypt(
        input,
        aes,
        Buffer.concat([body, authentication]),
      ),
    ),
    payload,
  );
  authentication[0] ^= 1;
  await assert.rejects(
    webcrypto.subtle.decrypt(input, aes, Buffer.concat([body, authentication])),
  );
});

test("empty, invalid, noncanonical and over-budget data produce no usable output", () => {
  for (const value of [
    "",
    "ZE==",
    "AEH_",
    "AEH/\n",
    Buffer.alloc(TX_MAX_BYTES + 1).toString("base64"),
  ]) {
    assert.throws(() => query("compressZlib", { payload: value }));
  }
  const incompressible = randomBytes(TX_MAX_BYTES);
  assert.throws(
    () => query("compressZlib", { payload: incompressible.toString("base64") }),
    /larger than/,
  );
  // 2048-bit RSA with this protected header fits up to this exact payload.
  const largest = Buffer.alloc(97_977).toString("base64");
  const compact = query("encryptJwe", { payload: largest, recipientPublicKey });
  assert.equal(Buffer.from(compact, "base64").length, TX_MAX_BYTES - 1);
  const plaintext = Buffer.alloc(97_978).toString("base64");
  assert.throws(
    () => query("encryptJwe", { payload: plaintext, recipientPublicKey }),
    /budget/,
  );
});

test("only exact supported recipient public keys can be used", () => {
  const ec = generateKeyPairSync("ec", { namedCurve: "prime256v1" }).publicKey;
  const short = generateKeyPairSync("rsa", { modulusLength: 1024 }).publicKey;
  const rejected = [
    "AAAA",
    keys.privateKey.export({ type: "pkcs8", format: "der" }).toString("base64"),
    ec.export({ type: "spki", format: "der" }).toString("base64"),
    short.export({ type: "spki", format: "der" }).toString("base64"),
    Buffer.concat([
      Buffer.from(recipientPublicKey, "base64"),
      Buffer.of(0),
    ]).toString("base64"),
  ];
  for (const publicKey of rejected)
    assert.throws(
      () =>
        query("encryptJwe", {
          payload: payload.toString("base64"),
          recipientPublicKey: publicKey,
        }),
      /RSA SPKI public key/,
    );
});
