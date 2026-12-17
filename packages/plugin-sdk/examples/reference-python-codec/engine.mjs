import { loadMicroPython } from "@micropython/micropython-webassembly-pyscript";
export async function runCodec(source, direction, bytes, url, stage, setup) {
  const mp = await loadMicroPython({
    url,
    stdout: () => {},
    stderr: () => {},
    stdin: () => null,
  });
  setup?.(mp);
  mp.runPython(source);
  stage?.("invoke");
  mp.globals.set("_input_hex", Buffer.from(bytes).toString("hex"));
  mp.runPython(
    direction === "encode"
      ? "_result = encode(bytes.fromhex(_input_hex))"
      : "_result = decode(bytes.fromhex(_input_hex))",
  );
  stage?.("output");
  mp.runPython(`
if not isinstance(_result, (bytes, bytearray)) or len(_result) > 16384:
    raise ValueError("expected up to 16384 bytes")
_output_hex = bytes(_result).hex()
`);
  return {
    status: "ok",
    bytesBase64: Buffer.from(mp.globals.get("_output_hex"), "hex").toString(
      "base64",
    ),
  };
}
