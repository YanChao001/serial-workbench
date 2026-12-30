const dialog = "//*[@role='dialog']";

export const protocolLearningNativeLocators = {
  evidence: `${dialog}//section[./h4[normalize-space()='Sample evidence']]//code[normalize-space()='A5F1']`,
  edit: `${dialog}//button[normalize-space()='Edit this draft']`,
  editor: `${dialog}//textarea[@id=//label[normalize-space()='Protocol draft JSON']/@for]`,
  save: `${dialog}//button[normalize-space()='Save draft']`,
  cancelled: `${dialog}//*[normalize-space()='Draft save cancelled.']`,
  saved: `${dialog}//*[normalize-space()='Protocol draft saved.']`,
} as const;

export const protocolLearningDraftFileName = "protocol-draft.json";

export function editProtocolLearningDraft(text: string): string {
  const draft: unknown = JSON.parse(text);
  if (
    !draft ||
    typeof draft !== "object" ||
    !("version" in draft) ||
    draft.version !== "1" ||
    !("byteLength" in draft) ||
    draft.byteLength !== 4 ||
    !("fields" in draft) ||
    !Array.isArray(draft.fields)
  ) {
    throw new Error("Expected a version 1 protocol draft for four-byte frames");
  }
  const header = draft.fields.find(
    (field: unknown) =>
      field !== null &&
      typeof field === "object" &&
      "id" in field &&
      field.id === "constant_0",
  );
  if (!header) throw new Error("The protocol draft has no constant_0 field");
  header.id = "serial_header";
  return JSON.stringify(draft, null, 2);
}
