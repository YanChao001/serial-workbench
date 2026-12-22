#!/usr/bin/python3
"""Drive one shortcut on the owned X11 window and read its AT-SPI focus."""

import json
import os
import re
import sys

from linux_atspi import Atspi, GLib, children, descendants, wait_for, with_state, xdo


def speech_after_key(log, offset, expected):
    # 诊断日志还包含对象名、事件和候选语句，只接受读屏器最终交给语音层的文本。
    log.seek(offset)
    for line in log.read().splitlines():
        match = re.match(rb"^\d\d:\d\d:\d\d\.\d+ - SPEECH OUTPUT: '(.*?)' ", line)
        if match:
            speech = match[1].decode("utf-8")
            if expected in speech:
                return speech
    return None


def main(pid, key, expected, message):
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
        or key not in ("F4", "shift+F6", "ctrl+shift+f", "F6", "bracketleft", "Escape")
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
                if name == expected and (key != "Escape" or "button" in role):
                    return {"key": key, "name": name, "role": role}

    owner = xdo("getactivewindow")
    if xdo("getwindowpid", owner) != pid:
        raise RuntimeError("The workbench does not own the active window")
    with open(os.environ["SWB_E2E_ORCA_LOG"], "rb") as log:
        offset = log.seek(0, os.SEEK_END)
        xdo("key", "--clearmodifiers", key)
        try:
            result = wait_for(f"AT-SPI focus on {expected!r}", focused)
            result["speech"] = wait_for(
                f"Orca to speak {message!r}",
                lambda: speech_after_key(log, offset, message),
            )
        except RuntimeError:
            print(f"{key} focused objects: {observed}", file=sys.stderr)
            log.seek(offset)
            lines = [line for line in log.read().splitlines() if b"SPEECH OUTPUT:" in line]
            for line in lines[-8:]:
                print(line.decode("utf-8", "replace")[:180], file=sys.stderr)
            raise
    if xdo("getactivewindow") != owner:
        raise RuntimeError("The shortcut left the workbench window")
    print(json.dumps(result))


if __name__ == "__main__":
    main(*sys.argv[1:])
