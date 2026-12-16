export const pipePackageId = "reference.pipe";
export const pipeProviderId = "reference.pipe.transport";

// A paired browser may not know which OS hosts the transport.
export function validPipeEndpoint(
  value: unknown,
  platform?: string,
): value is string {
  if (typeof value !== "string" || value.length > 128) return false;
  if (!value.startsWith("/"))
    return (
      (platform === undefined || platform === "win32") &&
      /^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/.test(value)
    );
  return (
    platform !== "win32" &&
    !value.includes("\0") &&
    new TextEncoder().encode(value).length <=
      (platform === undefined || platform === "linux" ? 107 : 103)
  );
}
