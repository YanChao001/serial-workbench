import { builtinProtocolLearningAction } from "./action-id.ts";
import { registerProtocolLearning } from "./main.ts";

export const register = registerProtocolLearning(builtinProtocolLearningAction);
