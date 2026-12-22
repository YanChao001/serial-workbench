#!/usr/bin/python3
"""Private notification peer for the hosted X11 workbench."""

import json
import os
import sys

import dbus.service
from dbus.mainloop.glib import DBusGMainLoop
from gi.repository import GLib

BUS = "org.freedesktop.Notifications"
WATCHER = "org.kde.StatusNotifierWatcher"


class Notifications(dbus.service.Object):
    deliveries = 0
    actions = 0

    @dbus.service.method(BUS, in_signature="susssasa{sv}i", out_signature="u")
    def Notify(self, app, replaces, icon, title, body, actions, hints, timeout):
        self.deliveries += 1
        print(json.dumps({
            "body": body,
            "actions": actions,
            "sound": hints.get("sound-name"),
        }), flush=True)
        return self.deliveries

    @dbus.service.signal(BUS, signature="us")
    def ActionInvoked(self, notification_id, action):
        self.actions += 1


class TrayWatcher(dbus.service.Object):
    """Receive the running application's Ayatana registration on this private bus."""

    item = None

    @dbus.service.method(dbus.PROPERTIES_IFACE, in_signature="s", out_signature="a{sv}")
    def GetAll(self, interface):
        if interface != WATCHER:
            return {}
        return {
            "RegisteredStatusNotifierItems": dbus.Array(["".join(self.item)] if self.item else [], signature="s"),
            "IsStatusNotifierHostRegistered": dbus.Boolean(True),
            "ProtocolVersion": dbus.Int32(0),
        }

    @dbus.service.method(WATCHER, in_signature="s", out_signature="", sender_keyword="sender")
    def RegisterStatusNotifierItem(self, path, sender=None):
        bus = dbus.SessionBus()
        daemon = bus.get_object(dbus.BUS_DAEMON_NAME, dbus.BUS_DAEMON_PATH)
        pid = dbus.Interface(daemon, dbus.BUS_DAEMON_IFACE).GetConnectionUnixProcessID(sender)
        if pid != int(os.environ["STARTER_E2E_APP_PID"]):
            return
        if self.item is None:
            print(json.dumps("registered"), flush=True)
        self.item = (sender, path)

    def select(self, label):
        sender, path = self.item
        bus = dbus.SessionBus()
        props = dbus.Interface(bus.get_object(sender, path), dbus.PROPERTIES_IFACE)
        menu_path = props.Get("org.kde.StatusNotifierItem", "Menu")
        menu = dbus.Interface(bus.get_object(sender, menu_path), "com.canonical.dbusmenu")
        _, (_, _, items) = menu.GetLayout(0, 1, ["label", "enabled", "visible"])
        labels = [str(fields.get("label", "")) for _, fields, _ in items]
        if labels != ["Show main window", "Move main window to primary display", "Open secondary window", "Quit"]:
            raise RuntimeError(f"Unexpected tray menu {labels!r}")
        item, fields, _ = items[labels.index(label)]
        if not fields.get("enabled", True) or not fields.get("visible", True):
            raise RuntimeError(f"{label} is unavailable")
        menu.Event(item, "clicked", dbus.Int32(0), dbus.UInt32(0))
        print(json.dumps(label), flush=True)


def main():
    if (
        os.environ.get("GITHUB_ACTIONS") != "true"
        or os.environ.get("RUNNER_ENVIRONMENT") != "github-hosted"
        or os.environ.get("STARTER_E2E_VIRTUAL_ONLY") != "1"
        or os.environ.get("SWB_E2E_ATSPI") != "1"
        or not os.environ.get("DBUS_SESSION_BUS_ADDRESS")
    ):
        raise RuntimeError("Expected an isolated hosted desktop")

    DBusGMainLoop(set_as_default=True)
    name = dbus.service.BusName(BUS, bus=dbus.SessionBus(), do_not_queue=True)
    peer = Notifications(name, "/org/freedesktop/Notifications")
    watcher = TrayWatcher(dbus.SessionBus(), "/StatusNotifierWatcher")
    watcher_name = dbus.service.BusName(WATCHER, bus=dbus.SessionBus(), do_not_queue=True)
    loop = GLib.MainLoop()

    def command(stream, condition):
        message = stream.readline()
        if message in ("show\n", "recover\n"):
            watcher.select("Show main window" if message == "show\n" else "Move main window to primary display")
            return True
        if message == "activate\n" and peer.deliveries == 1 and not peer.actions:
            peer.ActionInvoked(1, "default")
            return True
        loop.quit()
        return False

    GLib.io_add_watch(sys.stdin, GLib.IO_IN | GLib.IO_HUP, command)
    loop.run()
    print(json.dumps({"notifications": peer.deliveries, "actions": peer.actions}), flush=True)


if __name__ == "__main__":
    main()
