"""Read native titles and accessible names without activating either plugin."""

import json
import os
import sys

from linux_atspi import Atspi, GLib, children, wait_for, with_state, xdo


def snapshot(title, count):
    pid = os.environ["STARTER_E2E_APP_PID"]
    if (
        os.environ.get("STARTER_E2E_PHASE") != "plugin-windows"
        or os.environ.get("STARTER_E2E_VIRTUAL_ONLY") != "1"
        or os.environ.get("RUNNER_ENVIRONMENT") != "github-hosted"
        or os.environ.get("GDK_BACKEND") != "x11"
        or int(pid) <= 0
    ):
        raise RuntimeError("Expected the isolated virtual desktop")
    Atspi.init()
    desktop = Atspi.get_desktop(0)
    context = GLib.MainContext.default()
    owner = xdo("getactivewindow")
    if xdo("getwindowpid", owner) != pid:
        raise RuntimeError("The application lost foreground focus")
    observed = {}

    def observe():
        while context.pending():
            context.iteration(False)
        windows = {
            xid: xdo("getwindowname", xid)
            for xid in xdo("search", "--onlyvisible", "--pid", pid).splitlines()
        }
        frames = [
            node.get_name()
            for app in children(desktop)
            if app.get_process_id() == int(pid)
            for node in children(app)
            if node.get_role() == Atspi.Role.FRAME
            and with_state(node, Atspi.StateType.SHOWING)
        ]
        observed.update(windows=windows, frames=frames)
        ids = sorted(xid for xid, name in windows.items() if name == title)
        if len(ids) == count and frames.count(title) == count:
            if xdo("getactivewindow") != owner or owner in ids:
                raise RuntimeError("A plugin took focus during the title update")
            return dict(owner=owner, windows=ids, title=title, accessible=frames.count(title))

    try:
        return wait_for(f"{count} native and accessible titles {title!r}", observe)
    except RuntimeError:
        print(observed, file=sys.stderr)
        raise


if __name__ == "__main__":
    print(json.dumps(snapshot(sys.argv[1], int(sys.argv[2]))))
