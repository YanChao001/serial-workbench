import { randomUUID } from "node:crypto";
import {
  Variant,
  type ManagedObjects,
  type ManagedObjectTree,
  type MessageBus,
} from "dbus-native";
import type {
  NodeRegister,
  TransportConnection,
  TransportOpenOptions,
} from "@serial-workbench/plugin-sdk/node";
import {
  characteristicInterface,
  deviceInterface,
  directory,
  serviceInterface,
  select,
  type Peripheral,
} from "./catalog.ts";
import { notificationQueue } from "./notifications.ts";

const plugin = "swb.market.bluez-uart";
const stale = () => new Error("Refresh BLE peripherals and select again");

// 一次发现保留同一条系统总线，观察掉线再上线且路径、服务完全相同的情形。
class Directory {
  private known = new Map<string, Peripheral>();
  private timer?: ReturnType<typeof setTimeout>;
  private opening?: Peripheral;
  private ended?: Promise<void>;
  private readonly rx = notificationQueue(() => this.invalidate());
  private notifyPath?: string;
  private readonly ready: Promise<ManagedObjects>;

  private readonly bus: MessageBus;
  private readonly retire: () => void;

  constructor(bus: MessageBus, retire: () => void) {
    this.bus = bus;
    this.retire = retire;
    bus.connection.on("error", this.invalidate);
    bus.connection.on("close", this.invalidate);
    this.ready = this.observe();
  }

  private invalidate = () => {
    if (!this.ended) void this.shutdown();
  };

  private async observe() {
    const view = await this.bus.objects("org.bluez", "/");
    view.on("stale", this.invalidate);
    view.on("removed", (path, names) => {
      if (
        names.some((name) =>
          [deviceInterface, serviceInterface, characteristicInterface].includes(
            name,
          ),
        )
      )
        this.changed(path);
    });
    view.on("added", (path, added) => {
      if (
        [deviceInterface, serviceInterface, characteristicInterface].some(
          (name) => name in added,
        )
      )
        this.changed(path);
    });
    view.on("changed", (path, iface, values, missing) => {
      const relevant =
        iface === deviceInterface
          ? ["Connected", "ServicesResolved", "Address", "AddressType"]
          : iface === serviceInterface
            ? ["UUID", "Device"]
            : iface === characteristicInterface
              ? ["Service", "UUID", "Flags", "MTU"]
              : [];
      if (relevant.some((key) => key in values || missing.includes(key)))
        this.changed(path);
      if (
        path === this.notifyPath &&
        iface === characteristicInterface &&
        "Value" in values
      )
        this.rx.push(values.Value);
    });
    if (
      this.ended ||
      view.closed ||
      (await this.bus.getNameOwner("org.bluez")) !== view.owner
    )
      throw stale();
    return view;
  }

  private changed(path: string) {
    for (const device of this.known.values()) {
      if (device.path === path || path.startsWith(device.path + "/")) {
        this.known.delete(device.id);
        if (this.opening === device) this.invalidate();
      }
    }
  }

  private shutdown(notify?: { owner: string; path: string }) {
    if (!this.ended) {
      clearTimeout(this.timer);
      this.rx.close();
      this.known.clear();
      this.ended = Promise.resolve()
        .then(async () => {
          try {
            if (notify)
              await this.bus.invoke({
                destination: notify.owner,
                path: notify.path,
                interface: characteristicInterface,
                member: "StopNotify",
              });
          } finally {
            await this.bus.close();
          }
        })
        .finally(this.retire);
    }
    return this.ended;
  }

  dispose() {
    return this.shutdown();
  }

  async discover() {
    const view = await this.ready;
    if (this.ended) throw stale();
    if (!this.opening) {
      clearTimeout(this.timer);
      this.timer = setTimeout(this.invalidate, 120_000);
      this.timer.unref();
    }
    const peripherals = directory(view.objects).map((entry) => {
      let current = this.known.get(entry.id);
      if (!current || current.identity !== entry.identity) {
        current = { ...entry, revision: randomUUID().replaceAll("-", "") };
        this.known.set(entry.id, current);
      }
      const { id, name, services } = entry;
      return { id, name, services, revision: current.revision };
    });
    return { peripherals };
  }

  async open({
    params,
    signal,
  }: TransportOpenOptions): Promise<TransportConnection> {
    signal.throwIfAborted();
    const device =
      typeof params.peripheralId === "string" &&
      this.known.get(params.peripheralId);
    const binding = device && select(device, params);
    if (!device || !binding || this.ended) throw stale();
    if (this.opening) throw new Error("BLE transport is busy");
    this.opening = device;
    clearTimeout(this.timer);
    try {
      const view = await this.ready;
      const destination = view.owner;
      const current = await this.bus.invoke<ManagedObjectTree>(
        {
          destination,
          path: "/",
          interface: "org.freedesktop.DBus.ObjectManager",
          member: "GetManagedObjects",
        },
        { signal },
      );
      const fresh = directory(current).find((item) => item.id === device.id);
      signal.throwIfAborted();
      if (
        this.ended ||
        fresh?.identity !== device.identity ||
        this.known.get(device.id) !== device
      )
        throw stale();
      this.notifyPath = binding.notify;
      await this.bus.invoke(
        {
          destination,
          path: binding.notify,
          interface: characteristicInterface,
          member: "StartNotify",
        },
        { signal },
      );
      signal.throwIfAborted();
      if (this.ended) throw stale();
      return {
        read: this.rx.read,
        write: async ({ bytes, signal, waitMs }) => {
          signal.throwIfAborted();
          let accepted = 0;
          const deadline = performance.now() + waitMs;
          while (accepted < bytes.length && !this.ended && !signal.aborted) {
            const timeout = Math.ceil(deadline - performance.now());
            if (timeout <= 0) break;
            const end = Math.min(accepted + binding.payloadBytes, bytes.length);
            try {
              await this.bus.invoke(
                {
                  destination,
                  path: binding.write,
                  interface: characteristicInterface,
                  member: "WriteValue",
                  signature: "aya{sv}",
                  body: [
                    Buffer.from(bytes.subarray(accepted, end)),
                    { type: new Variant("s", binding.mode) },
                  ],
                },
                { signal, timeout },
              );
            } catch (error) {
              // 在途结果不明，不能把本片当成未写而重发。
              this.invalidate();
              throw error;
            }
            accepted = end;
          }
          return accepted;
        },
        close: () =>
          this.shutdown({ owner: destination, path: binding.notify }),
      };
    } catch (error) {
      await this.shutdown();
      throw error;
    }
  }
}

export function bluezPlugin(connect: () => MessageBus): NodeRegister {
  return (context) => {
    let current: Directory | undefined;
    let stopped = false;
    context.queries.register(plugin + ".discover", async () => {
      if (stopped) throw stale();
      const active = (current ??= new Directory(connect(), () => {
        current = undefined;
      }));
      try {
        return await active.discover();
      } catch (error) {
        await active.dispose();
        throw error;
      }
    });
    context.transports.register(plugin + ".transport", async (options) => {
      if (!current || stopped) throw stale();
      return current.open(options);
    });
    return async () => {
      stopped = true;
      await current?.dispose();
    };
  };
}
