import { createServer } from "node:net";
import { ModbusRequestReader } from "../packages/plugin-sdk/examples/reference-modbus-slave/request-reader.ts";
import { modbusTransport } from "../packages/plugin-sdk/examples/reference-protocol-fields/modbus-frame.ts";
import { modbusInteger } from "../packages/plugin-sdk/examples/reference-protocol-fields/modbus-pdu.ts";
import {
  modbusServerLimits,
  parseModbusServerModel,
  simulateModbusServer,
} from "../packages/plugin-sdk/examples/reference-protocol-fields/modbus-server.ts";
import example from "../resources/examples/workbench/modbus-server.json" with { type: "json" };
import { readBoundedText } from "./read-bounded-text.mjs";

function serve(socket, transport, initial) {
  const reader = new ModbusRequestReader(transport);
  let model = initial;
  let sequence = 0n;
  let offset = 0n;
  socket.on("error", () => socket.destroy());
  socket.on("data", (bytes) => {
    const chunk = {
      bytes,
      eventSeq: String(++sequence),
      byteStart: String(offset),
    };
    offset += BigInt(bytes.length);
    for (const frame of reader.consume(chunk)) {
      const result = simulateModbusServer(transport, frame.bytes, model);
      model = result.model;
      if ("responseBytes" in result && !socket.write(result.responseBytes)) {
        // A client that does not consume replies must not grow an unbounded send queue.
        socket.destroy();
        return;
      }
    }
    if (reader.fault) socket.destroy();
  });
}

try {
  const [mode, portText = "7411", path, ...rest] = process.argv.slice(2);
  if (
    !mode ||
    rest.length ||
    !/^\d{1,5}$/.test(portText) ||
    Number(portText) > 65535
  )
    throw new Error(
      "Usage: pnpm simulate:modbus <rtu|ascii|tcp> [port] [model.json]",
    );
  const transport = modbusTransport(mode);
  const initial = parseModbusServerModel(
    path === undefined
      ? example
      : JSON.parse(readBoundedText(path, modbusServerLimits.definition)),
  );
  if (transport !== "tcp")
    modbusInteger(initial.unitId, 1, 247, "model.unitId");
  const server = createServer((socket) => serve(socket, transport, initial));
  server.maxConnections = 1;
  server.on("error", (error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
  server.listen(Number(portText), "127.0.0.1", () => {
    const address = server.address();
    console.log(`${address.address}:${address.port}`);
  });
} catch (error) {
  console.error(error.message);
  process.exitCode = 2;
}
