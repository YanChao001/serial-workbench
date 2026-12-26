export function formatSocketAddress(host: string, port: number | string) {
  return (host.includes(":") ? "[" + host + "]" : host) + ":" + port;
}
