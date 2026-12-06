import assert from "node:assert/strict";
import { withFileTransferPeer } from "./file-transfer-peer.mjs";

const rawPrompt = "\r\nraw REPL; CTRL-B to exit\r\n>";
const friendlyPrompt =
  "\r\nMicroPython v1.29.0 on an isolated test peer\r\n>>> ";
const initialFile = "/flash/wave.bin";

const hex = (text) => Buffer.from(text).toString("hex");
const wirePath = (path) => `binascii.unhexlify('${hex(path)}').decode()`;

export function withDeviceFilesPeer(work) {
  return withFileTransferPeer(async (tcp) => {
    const files = new Map([[initialFile, Buffer.from("0004ff0a", "hex")]]);
    const commands = [];
    let consumed = 0;

    async function exchange(action, path, expected) {
      assert.deepEqual(await tcp.read(1), Buffer.of(1));
      await tcp.write(rawPrompt);
      const command = await tcp.readUntil(4, 16_384);
      const wire = command.toString("ascii");
      assert.ok(wire.startsWith("exec(") && wire.endsWith(", {})"));
      const program = JSON.parse(wire.slice(5, -5));
      assert.equal(typeof program, "string");
      const lines = program.split("\n");
      let reply;
      let contentHex;
      switch (action) {
        case "list": {
          assert.equal(path, "/flash");
          assert.ok(lines.includes(`p = ${wirePath(path)}`));
          assert.ok(
            lines.includes("for i, item in enumerate(os.ilistdir(p)):"),
          );
          reply =
            [...files]
              .sort(([left], [right]) => (left < right ? -1 : 1))
              .map(
                ([file, contents]) =>
                  `F|${hex(file.slice(7))}|${contents.length}\r\n`,
              )
              .join("") + "E|0\r\n";
          break;
        }
        case "read": {
          const { offset, length } = expected;
          assert.ok(lines.includes(`with open(${wirePath(path)}, 'rb') as f:`));
          assert.ok(lines.includes(` f.seek(${offset})`));
          assert.ok(lines.includes(` data = f.read(${length + 1})`));
          const bytes = files.get(path);
          assert.ok(bytes);
          contentHex = bytes.subarray(offset, offset + length).toString("hex");
          reply = `${contentHex}|${Number(bytes.length > offset + length)}\r\n`;
          break;
        }
        case "create": {
          assert.ok(path.startsWith("/flash/") && !files.has(path));
          const prefix = `print(create(${wirePath(path)}, binascii.unhexlify('`;
          const data = lines.at(-1);
          assert.ok(data.startsWith(prefix) && data.endsWith("')))"));
          contentHex = data.slice(prefix.length, -4);
          assert.equal(contentHex, expected.toString("hex"));
          assert.ok(lines.includes("  with fs.open(relative, 'xb') as f:"));
          const bytes = Buffer.from(contentHex, "hex");
          files.set(path, bytes);
          reply = `C|${bytes.length}\r\n`;
          break;
        }
        case "delete":
          assert.ok(lines.includes(`print(remove_file(${wirePath(path)}))`));
          assert.ok(lines.includes("  fs.remove(relative)"));
          assert.notEqual(path, initialFile);
          assert.ok(files.delete(path));
          reply = "D\r\n";
          break;
        default:
          assert.fail(`Unexpected device file action ${action}`);
      }
      await tcp.write("OK" + reply + "\x04\x04>");
      assert.deepEqual(await tcp.read(1), Buffer.of(2));
      await tcp.write(friendlyPrompt);
      consumed += command.length + 3;
      commands.push({ action, path, contentHex, commandBytes: command.length });
    }

    const result = await work({ ...tcp, exchange, commands });
    assert.equal(tcp.received(), consumed, "Unexpected additional peer bytes");
    return result;
  });
}
