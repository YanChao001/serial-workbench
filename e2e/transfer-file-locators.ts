export const transferFileLocators = {
  source: {
    button: '//button[@aria-label="Select source file"]',
    field:
      '//input[@readonly and @id=//label[normalize-space()="Source file"]/@for]',
  },
  prefix: {
    button: '//button[@aria-label="Choose partial file"]',
    field:
      '//input[@readonly and @id=//label[normalize-space()="Previous partial file (optional)"]/@for]',
  },
  target: {
    button: '//button[@aria-label="Choose save location"]',
    field:
      '//input[@readonly and @id=//label[normalize-space()="Save location"]/@for]',
  },
} as const;
