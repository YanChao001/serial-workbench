export function shippedChart(): {
  html: string;
  css: string;
  script: string;
  parserId: string;
  parserVersion: string;
};

export function unsignedChart(): ReturnType<typeof shippedChart>;
