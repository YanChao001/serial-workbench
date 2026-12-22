#!/usr/bin/python3
"""Drive one shortcut on the owned X11 window and read its AT-SPI focus."""

import json
import os
import sys

from linux_atspi import Atspi, GLib, children, descendants, wait_for, with_state, xdo


def main(pid, key, expected):
    if (
        sys.platform != "linux"
        or os.environ.get("GITHUB_ACTIONS") != "true"
        or os.environ.get("RUNNER_ENVIRONMENT") != "github-hosted"
        or os.environ.get("STARTER_E2E_VIRTUAL_ONLY") != "1"
        or os.environ.get("SWB_E2E_ATSPI") != "1"
        or os.environ.get("GDK_BACKEND") != "x11"
        or not os.environ.get("DISPLAY")
        or not os.environ.get("DBUS_SESSION_BUS_ADDRESS")
        or int(pid) <= 0
        or key not in ("F4", "shift+F6", "ctrl+shift+f", "F6")
    ):
        raise RuntimeError("Expected a hosted virtual X11 desktop and a workbench shortcut")

    Atspi.init()
    desktop = Atspi.get_desktop(0)
    context = GLib.MainContext.default()
    observed = []

    def focused():
        while context.pending():
            context.iteration(False)
        observed.clear()
        for app in children(desktop):
            if app.get_process_id() != int(pid):
                continue
            for node in descendants(app):
                if not with_state(node, Atspi.StateType.FOCUSED):
                    continue
                name, role = node.get_name(), node.get_role_name()
                observed.append((name, role))
                if name == expected:
                    return {"key": key, "name": name, "role": role}

    owner = xdo("getactivewindow")
    if xdo("getwindowpid", owner) != pid:
        raise RuntimeError("The workbench does not own the active window")
    xdo("key", "--clearmodifiers", key)
    try:
        result = wait_for(f"AT-SPI focus on {expected!r}", focused)
    except RuntimeError:
        print(f"{key} focused objects: {observed}", file=sys.stderr)
        raise
    if xdo("getactivewindow") != owner:
        raise RuntimeError("The shortcut left the workbench window")
    print(json.dumps(result))


if __name__ == "__main__":
    main(*sys.argv[1:])
