#!/usr/bin/python3
"""Private notification peer for the hosted X11 workbench."""

import json
import os
import sys

import dbus.service
from dbus.mainloop.glib import DBusGMainLoop
from gi.repository import GLib

BUS = "org.freedesktop.Notifications"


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
    loop = GLib.MainLoop()

    def command(stream, condition):
        if stream.readline() == "activate\n" and peer.deliveries == 1 and not peer.actions:
            peer.ActionInvoked(1, "default")
            return True
        loop.quit()
        return False

    GLib.io_add_watch(sys.stdin, GLib.IO_IN | GLib.IO_HUP, command)
    print(json.dumps("ready"), flush=True)
    loop.run()
    print(json.dumps({"notifications": peer.deliveries, "actions": peer.actions}), flush=True)


if __name__ == "__main__":
    main()
