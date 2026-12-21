import type {
  NodeContext,
  NodeRegister,
} from "../../packages/plugin-sdk/src/node";

export function buildOfflineBle(): Promise<{
  manifest: unknown;
  id: string;
  provider: string;
  draft: string;
  register(
    context: Pick<NodeContext, "queries" | "transports">,
  ): ReturnType<NodeRegister>;
}>;

export function buildOfflineFraming(): Promise<{
  manifest: unknown;
  register: NodeRegister;
}>;
