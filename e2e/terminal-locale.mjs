// Only complete records from the requested native plugin window count.
export function latestViewLocale(log, view) {
  const marker = `e2e_node_view_locale view=${view} locale=`;
  const lines = log.split("\n");
  lines.pop();
  const last = lines.findLast((line) => line.includes(marker));
  return last?.split(marker).at(-1).trim();
}
