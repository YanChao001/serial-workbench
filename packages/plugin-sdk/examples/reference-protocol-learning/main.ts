import type { NodeRegister } from "@serial-workbench/plugin-sdk/node";
import {
  maxLearningFrameBytes,
  maxLearningSamples,
  protocolLearningAction,
} from "./action-id.ts";
import { ProtocolFieldError } from "../reference-framing/protocol-fields.ts";
import { inferProtocol } from "./infer-protocol.ts";

export { protocolLearningAction } from "./action-id.ts";

export const registerProtocolLearning =
  (actionId: string): NodeRegister =>
  (context) => {
    context.actions.register(actionId, ({ params }, task) => {
      try {
        task.signal.throwIfAborted();
        if (
          !Array.isArray(params.samples) ||
          params.samples.length === 0 ||
          params.samples.length > maxLearningSamples
        )
          throw new ProtocolFieldError(
            "samples",
            "Expected a bounded frame array",
          );
        const inputs: readonly unknown[] = params.samples;
        const samples = inputs.map((value, index) => {
          if (
            typeof value === "string" &&
            value.length <= 4 * Math.ceil(maxLearningFrameBytes / 3)
          ) {
            const bytes = Buffer.from(value, "base64");
            if (
              bytes.length > 0 &&
              bytes.length <= maxLearningFrameBytes &&
              bytes.toString("base64") === value
            )
              return bytes;
          }
          throw new ProtocolFieldError(
            `samples[${index}]`,
            "Expected canonical base64 frame bytes",
          );
        });
        return inferProtocol(samples, task.signal);
      } catch (error) {
        task.signal.throwIfAborted();
        if (!(error instanceof ProtocolFieldError)) throw error;
        return { status: "invalid", path: error.path };
      }
    });
    return () => {};
  };

export const register = registerProtocolLearning(protocolLearningAction);
