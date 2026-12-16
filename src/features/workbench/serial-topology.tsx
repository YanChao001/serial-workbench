import { useState } from "react";
import type { DeviceDescriptor } from "@serial-workbench/contracts";
import { Button } from "@/components/ui/button";

type Props = {
  devices: readonly DeviceDescriptor[];
  selected: DeviceDescriptor;
  label: string;
  onSelect: (device: DeviceDescriptor) => void;
};

type Branch = { children: Map<string, Branch>; ports: DeviceDescriptor[] };

function segments(device: DeviceDescriptor) {
  const { transport, topologyPath: path } = device.fingerprint;
  if (transport !== "serial" || !path) return;
  // Keep opaque identifiers intact in the identity popover.
  if (path.startsWith("/sys/devices/") || path.startsWith("IOService:/"))
    return path.split("/").filter(Boolean);
  if (/^(PCIROOT|ACPI|USBROOT)\(/i.test(path) && path.includes("#"))
    return path.split("#");
}

function branch(): Branch {
  return { children: new Map(), ports: [] };
}

function buildTree(devices: Props["devices"], hostId: string) {
  const root = branch();
  for (const device of devices) {
    if (device.hostId !== hostId) continue;
    const parts = segments(device);
    if (!parts) continue;
    let parent = root;
    for (const part of parts) {
      let child = parent.children.get(part);
      if (!child) {
        child = branch();
        parent.children.set(part, child);
      }
      parent = child;
    }
    parent.ports.push(device);
  }
  return root;
}

export function SerialTopology({ devices, selected, label, onSelect }: Props) {
  const [open, setOpen] = useState(false);
  if (!segments(selected)) return null;

  function renderBranch(node: Branch, depth: number) {
    return (
      <ul className={depth > 0 && depth <= 6 ? "border-l pl-2" : undefined}>
        {Array.from(node.children, ([part, child]) => (
          <li key={part}>
            <span className="text-muted-foreground wrap-anywhere">{part}</span>
            {renderBranch(child, depth + 1)}
          </li>
        ))}
        {node.ports.map((port) => (
          <li key={port.deviceId}>
            <Button
              variant="ghost"
              size="sm"
              className="max-w-full"
              aria-current={port === selected ? "true" : undefined}
              onClick={() => onSelect(port)}
            >
              <span className="truncate" title={port.systemName}>
                {port.systemName}
              </span>
              {port === selected && <span aria-hidden="true">✓</span>}
            </Button>
          </li>
        ))}
      </ul>
    );
  }

  return (
    <details
      className="py-2 text-sm"
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary className="cursor-pointer">{label}</summary>
      {open && renderBranch(buildTree(devices, selected.hostId), 0)}
    </details>
  );
}
