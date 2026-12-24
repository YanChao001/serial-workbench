import {
  CommandSequenceError,
  commandSequenceMaxBytes,
} from "../../../packages/plugin-sdk/examples/reference-automation/command-sequence-model";

export class SequenceDefinitionLimitError extends CommandSequenceError {
  constructor() {
    super("$", "Expected a bounded UTF-8 JSON definition");
  }
}

export function readSequenceDefinition(definition: string): unknown {
  if (
    definition.length > commandSequenceMaxBytes ||
    new TextEncoder().encode(definition).length > commandSequenceMaxBytes
  ) {
    throw new SequenceDefinitionLimitError();
  }
  try {
    return JSON.parse(definition) as unknown;
  } catch {
    throw new CommandSequenceError("$", "Invalid JSON definition");
  }
}
