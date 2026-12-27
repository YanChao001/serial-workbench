#!/usr/bin/python3
"""Drive one shortcut on the owned X11 window and read its AT-SPI focus."""

import json
import os
import re
import sys
import time

from linux_atspi import Atspi, GLib, children, descendants, wait_for, with_state, xdo


SPEECH_INTERVAL = 0.65


def speech_since(log, offset):
    # 诊断日志还包含对象名、事件和候选语句，只接受读屏器最终交给语音层的文本。
    log.seek(offset)
    for line in log.read().splitlines():
        match = re.match(rb"^\d\d:\d\d:\d\d\.\d+ - SPEECH OUTPUT: '(.*?)' ", line)
        if match:
            yield match[1].decode("utf-8")


def speech_after_key(log, offset, expected):
    return next((s for s in speech_since(log, offset) if expected in s), None)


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
        or key not in (
            "F4", "shift+F6", "ctrl+shift+f", "F6", "bracketleft", "Escape",
            "Tab", "Home", "End", "Left", "Right", "observe", "alt+Tab",
        )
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
            windows = list(children(app))
            for window in windows:
                if len(windows) > 1 and not with_state(window, Atspi.StateType.ACTIVE):
                    continue
                for node in descendants(window):
                    if not with_state(node, Atspi.StateType.FOCUSED):
                        continue
                    name, role = node.get_name(), node.get_role_name()
                    observed.append((name, role))
                    if name == expected and (key != "Escape" or "button" in role):
                        return {"key": key, "name": name, "role": role, "window": owner}

    owner = xdo("getactivewindow")
    if xdo("getwindowpid", owner) != pid:
        raise RuntimeError("The workbench does not own the active window")
    with open(os.environ["SWB_E2E_ORCA_LOG"], "rb") as log:
        offset = log.seek(0, os.SEEK_END)
        if key == "alt+Tab":
            # 先由窗口管理器切换，WebDriver 留在次窗，避免 set_focus 改写事件顺序。
            if (expected != "Frame cursor" or not message.isdecimal()
                    or message == owner or xdo("getwindowpid", message) != pid):
                raise RuntimeError("Expected the original chart window")
            xdo("key", "--clearmodifiers", key)
            owner = message
            try:
                wait_for("original X11 window", lambda: xdo("getactivewindow") == owner)
                result = wait_for("active AT-SPI chart after Alt+Tab", focused)
                result["speech"] = wait_for(
                    "Orca to announce the returning window or its cursor",
                    lambda: next((s for s in speech_since(log, offset)
                                  if "Serial Workbench" in s or "Frame cursor" in s
                                  or re.search(r"Frame \d+ ·", s)), None),
                )
                time.sleep(SPEECH_INTERVAL)
                if xdo("getactivewindow") != owner or not focused():
                    raise RuntimeError("Lost chart focus after Alt+Tab")
            except RuntimeError:
                print(f"Alt+Tab active={xdo('getactivewindow')} expected={owner} "
                      f"focused={observed}", file=sys.stderr)
                raise
            finally:
                log.seek(offset)
                markers = (b"window:activate", b"window:deactivate", b"state-changed:focused",
                           b"ACTIVE SCRIPT", b"active script", b"locusOfFocus", b"LOCUS OF FOCUS",
                           b"SPEECH OUTPUT:")
                lines = [line for line in log if any(m in line for m in markers)]
                trace = [line.decode("utf-8", "replace").strip()[:200] for line in lines[-32:]]
                if sys.exc_info()[0] is not None:
                    print(*trace, sep="\n", file=sys.stderr)
            result["focusTrace"] = trace
            print(json.dumps(result))
            return
        if key == "observe":
            # 静默期间日志可以完全不增长。前后两个真实按键都必须有对应的朗读。
            if not 0 < int(message) <= offset:
                raise RuntimeError("Invalid or truncated Orca log during chart sampling")
            offset = int(message)
        else:
            if expected == "Frame cursor" and key != "Tab":
                wait_for("active AT-SPI cursor before navigation", focused)
                if xdo("getactivewindow") != owner:
                    raise RuntimeError("Window changed before cursor navigation")
            offset = log.seek(0, os.SEEK_END)
            xdo("key", "--clearmodifiers", key)
        try:
            result = wait_for(f"AT-SPI focus on {expected!r}", focused)
            if key != "observe":
                result["speech"] = wait_for(
                    f"Orca to speak {message!r}",
                    lambda: speech_after_key(log, offset, message),
                )
            if expected == "Frame cursor" or key == "observe":
                # 等候可能迟到的第二次朗读，也检查采样期间是否抢读。
                time.sleep(SPEECH_INTERVAL)
                spoken = list(speech_since(log, offset))
                if key == "observe":
                    result["utterances"] = len(spoken)
                    if spoken:
                        raise RuntimeError("Sampling interrupted the focused control")
                else:
                    result["readings"] = sum(len(re.findall(r"Frame \d+", s)) for s in spoken)
                    # 由桌面用例写完收据后统一断言，保留同一候选的双窗口结果。
                    log.seek(offset)
                    # Orca 可以合并相邻的排队事件。分开记录收到、实际处理和朗读的次数。
                    value_events = [
                        line for line in log
                        if b"object:property-change:accessible-value" in line
                        and b"Frame cursor" in line
                    ]
                    result["queuedValueEvents"] = sum(
                        b"Queueing object:property-change:accessible-value" in line
                        for line in value_events
                    )
                    result["valueEvents"] = sum(
                        b"OBJECT EVENT: object:property-change:accessible-value" in line
                        for line in value_events
                    )
                    if result["readings"] != 1:
                        result["utterances"] = spoken
        except RuntimeError:
            print(f"{key} focused objects: {observed}", file=sys.stderr)
            log.seek(offset)
            # 只保留隔离桌面本次按键的事件和读数，区分焦点、值变化及键盘回显。
            markers = (b"SPEECH OUTPUT:",)
            if expected == "Frame cursor":
                markers += (b"AXValue:", b"OBJECT EVENT", b"accessible-value", b"KEYBOARD EVENT:",
                            b"GENERATING SPEECH", b"object:property-change:", b"object:state-changed:focused")
            lines = [line for line in log.read().splitlines() if any(m in line for m in markers)]
            for line in lines[-48:]:
                print(line.decode("utf-8", "replace")[:180], file=sys.stderr)
            raise
    if xdo("getactivewindow") != owner:
        raise RuntimeError("The shortcut left the workbench window")
    print(json.dumps(result))


if __name__ == "__main__":
    main(*sys.argv[1:])
