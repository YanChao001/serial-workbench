export function parseTcpPort(value: string) {
  if (!/^\d{1,5}$/.test(value)) return undefined;
  const port = Number(value);
  return port > 0 && port <= 65_535 ? port : undefined;
}
