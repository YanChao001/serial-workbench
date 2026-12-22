import { createClient } from "dbus-native";
import { bluezPlugin } from "./backend.ts";

export const register = bluezPlugin(() => {
  if (process.platform !== "linux")
    throw new Error("BlueZ requires a Linux Host");
  return createClient({
    socket: "/run/dbus/system_bus_socket",
    plainValues: true,
    authMethods: ["EXTERNAL"],
    timeout: 3000,
  });
});
