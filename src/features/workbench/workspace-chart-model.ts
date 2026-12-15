import {
  compileProtocolFieldDocument,
  type FieldDefinitionFormat,
} from "../../../packages/plugin-sdk/examples/reference-framing/protocol-field-document";
import { ProtocolFieldError } from "../../../packages/plugin-sdk/examples/reference-framing/protocol-fields";
import { isChartField } from "./field-chart-model";

export function workspaceChartFields(
  definition: string,
  format: FieldDefinitionFormat,
): string[] {
  try {
    const { codec } = compileProtocolFieldDocument(definition, format);
    // 与实时图使用相同的数值筛选。零帧只用于取得字段描述，不作为采样。
    return codec
      .decode(new Uint8Array(codec.byteLength))
      .filter(isChartField)
      .map(({ id }) => id);
  } catch (error) {
    if (error instanceof ProtocolFieldError) return [];
    throw error;
  }
}
