export const pipePackageId = "reference.pipe";
export const pipeProviderId = "reference.pipe.transport";

export const pipeLimits = { windows: 128, linux: 107, macos: 103 } as const;

// The paired browser may run on a different platform from the Host.
export function pipeEndpointDetails(value: string) {
  if (!value.startsWith("/")) {
    return {
      kind: "windows" as const,
      length: value.length,
      valid:
        value.length <= pipeLimits.windows &&
        /^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/.test(value),
    };
  }
  const length = new TextEncoder().encode(value).length;
  return {
    kind: "unix" as const,
    length,
    valid: length <= pipeLimits.linux && !value.includes("\0"),
  };
}

export function validPipeEndpoint(
  value: unknown,
  platform?: string,
): value is string {
  if (typeof value !== "string" || value.length > pipeLimits.windows)
    return false;
  const endpoint = pipeEndpointDetails(value);
  if (!endpoint.valid || platform === undefined) return endpoint.valid;
  if (endpoint.kind === "windows") return platform === "win32";
  return (
    platform !== "win32" &&
    (platform === "linux" || endpoint.length <= pipeLimits.macos)
  );
}
