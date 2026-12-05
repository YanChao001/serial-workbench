const dialog = "//*[@role='dialog']";

export const protocolLearningNativeLocators = {
  evidence: `${dialog}//section[./h4[normalize-space()='Sample evidence']]//code[normalize-space()='A5F1']`,
  edit: `${dialog}//button[normalize-space()='Edit this draft']`,
  editor: `${dialog}//label[text()[normalize-space()='Protocol draft JSON']]//textarea`,
  save: `${dialog}//button[normalize-space()='Save draft']`,
  cancelled: `${dialog}//*[normalize-space()='Draft save cancelled.']`,
  saved: `${dialog}//*[normalize-space()='Protocol draft saved.']`,
} as const;
