import {
  constants,
  createCipheriv,
  createPublicKey,
  publicEncrypt,
  randomBytes,
  type KeyObject,
} from "node:crypto";
import { deflateSync } from "node:zlib";
import type { NodeRegister } from "@serial-workbench/plugin-sdk/node";

const prefix = "swb.reference.send-preprocess";
const TX_MAX_BYTES = 128 * 1024;
const maxPayloadBase64 = Math.ceil(TX_MAX_BYTES / 3) * 4;
const maxSpkiBase64 = 1024;
const ivBytes = 12;
const tagBytes = 16;
const protectedHeader = Buffer.from(
  '{"alg":"RSA-OAEP-256","enc":"A256GCM"}',
).toString("base64url");

function readPayload(input: unknown) {
  if (typeof input !== "string" || input.length > maxPayloadBase64)
    throw new Error("Payload exceeds the send preprocessing budget");
  const bytes = Buffer.from(input, "base64");
  if (
    bytes.length === 0 ||
    bytes.length > TX_MAX_BYTES ||
    bytes.toString("base64") !== input
  )
    throw new Error("Expected nonempty canonical Base64 payload");
  return bytes;
}

function readRecipient(input: unknown): {
  key: KeyObject;
  modulusBits: number;
} {
  const invalid = () =>
    new Error("Expected the recipient's 2048–4096 bit RSA SPKI public key");
  if (typeof input !== "string" || input.length > maxSpkiBase64)
    throw invalid();
  const der = Buffer.from(input, "base64");
  if (der.length === 0 || der.toString("base64") !== input) throw invalid();
  let key: KeyObject;
  try {
    key = createPublicKey({ key: der, format: "der", type: "spki" });
  } catch {
    throw invalid();
  }
  const modulusBits = key.asymmetricKeyDetails?.modulusLength ?? 0;
  if (
    key.asymmetricKeyType !== "rsa" ||
    modulusBits < 2048 ||
    modulusBits > 4096 ||
    !key.export({ format: "der", type: "spki" }).equals(der)
  )
    throw invalid();
  return { key, modulusBits };
}

function encryptJwe(cleartext: Buffer, key: KeyObject, modulusBits: number) {
  const base64UrlLength = (bytes: number) => Math.ceil((bytes * 4) / 3);
  const transferLength =
    4 +
    protectedHeader.length +
    base64UrlLength(Math.ceil(modulusBits / 8)) +
    base64UrlLength(ivBytes) +
    base64UrlLength(cleartext.length) +
    base64UrlLength(tagBytes);
  if (transferLength > TX_MAX_BYTES)
    throw new Error("Encrypted message exceeds the send preprocessing budget");

  const secret = randomBytes(32);
  try {
    const iv = randomBytes(ivBytes);
    const cipher = createCipheriv("aes-256-gcm", secret, iv, {
      authTagLength: tagBytes,
    });
    cipher.setAAD(Buffer.from(protectedHeader, "ascii"));
    const ciphertext = Buffer.concat([
      cipher.update(cleartext),
      cipher.final(),
    ]);
    const encryptedKey = publicEncrypt(
      {
        key,
        padding: constants.RSA_PKCS1_OAEP_PADDING,
        oaepHash: "sha256",
      },
      secret,
    );
    const token = [
      protectedHeader,
      encryptedKey.toString("base64url"),
      iv.toString("base64url"),
      ciphertext.toString("base64url"),
      cipher.getAuthTag().toString("base64url"),
    ].join(".");
    return Buffer.from(token, "ascii");
  } finally {
    secret.fill(0);
  }
}

export const register: NodeRegister = (context) => {
  context.queries.register(`${prefix}.encryptJwe`, ({ params }) => {
    const payload = readPayload(params.payload);
    const { key, modulusBits } = readRecipient(params.recipientPublicKey);
    const output = encryptJwe(payload, key, modulusBits);
    return { output: output.toString("base64") };
  });
  context.queries.register(`${prefix}.compressZlib`, ({ params }) => {
    const payload = readPayload(params.payload);
    const output = deflateSync(payload, {
      level: 6,
      maxOutputLength: TX_MAX_BYTES,
    });
    return { output: output.toString("base64") };
  });
  return () => {};
};
