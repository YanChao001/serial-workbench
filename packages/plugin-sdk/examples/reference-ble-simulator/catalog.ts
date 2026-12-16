export const blePackageId = "swb.market.ble-simulator";
export const bleProviderId = blePackageId + ".transport";
export const bleDiscoverId = blePackageId + ".discover";

function uuid(id: number) {
  return (
    "81d3" + id.toString(16).padStart(4, "0") + "-6d9c-49be-87ab-26b894d04932"
  );
}
function characteristic(
  id: number,
  notify: boolean,
  request: boolean,
  command: boolean,
) {
  return { uuid: uuid(id), notify, request, command };
}
export function simulatedCatalog() {
  return {
    revision: "sim-1",
    services: [
      {
        uuid: uuid(0x100),
        name: "UART A",
        payloadBytes: 20,
        characteristics: [
          characteristic(0x101, true, false, false),
          characteristic(0x102, true, false, false),
          characteristic(0x103, false, true, true),
          characteristic(0x104, false, false, true),
        ],
      },
      {
        uuid: uuid(0x200),
        name: "UART B",
        payloadBytes: 64,
        characteristics: [
          characteristic(0x201, true, false, false),
          characteristic(0x202, false, false, true),
        ],
      },
    ],
  };
}

export function resolveBinding(
  catalog: ReturnType<typeof simulatedCatalog>,
  params: Record<string, unknown>,
) {
  const { revision, service, notify, write, mode } = params;
  if (
    Object.keys(params).length !== 5 ||
    revision !== catalog.revision ||
    (mode !== "request" && mode !== "command")
  )
    return;
  const selected = catalog.services.find((s) => s.uuid === service);
  if (
    !selected?.characteristics.some((c) => c.uuid === notify && c.notify) ||
    !selected.characteristics.some((c) => c.uuid === write && c[mode])
  )
    return;
  return { payloadBytes: selected.payloadBytes, mode } as const;
}
