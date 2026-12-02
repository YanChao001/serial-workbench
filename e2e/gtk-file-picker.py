#!/usr/bin/python3
"""Exercise the owned real GTK file chooser inside an isolated CI X11 desktop."""

import json
import os
from pathlib import Path
import subprocess
import sys
import time

import gi

gi.require_version("Atspi", "2.0")
from gi.repository import Atspi, GLib

TITLES = {
    "Folder": "Select Folder",
    "Open": "Open File",
    "OpenForSave": "Open File",
    "Save": "Save File",
    "Replace": "Save File",
}
TITLE_SET = set(TITLES.values())


def xdo(*arguments, check=True):
    result = subprocess.run(
        ["xdotool", *arguments], capture_output=True, text=True, timeout=3, check=check
    )
    return result.stdout.strip()


def children(node):
    for index in range(node.get_child_count()):
        child = node.get_child_at_index(index)
        if child is not None:
            yield child


def descendants(node):
    for child in children(node):
        yield child
        yield from descendants(child)


def wait_for(description, observe, timeout=8):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        try:
            value = observe()
            if value:
                return value
        except GLib.Error:
            # AT-SPI objects can disappear while a native dialog is closing.
            pass
        time.sleep(0.1)
    raise RuntimeError(f"Timed out waiting for {description}")


def with_state(node, *states):
    current = node.get_state_set()
    return all(current.contains(state) for state in states)


def visible_button(dialog, name):
    for control in descendants(dialog):
        if (
            control.get_role() == Atspi.Role.PUSH_BUTTON
            and (control.get_name() or "").lstrip("_") == name
            and with_state(control, Atspi.StateType.SHOWING, Atspi.StateType.ENABLED)
        ):
            return control
    return None


class Picker:
    def __init__(self, pid, owner):
        self.pid = str(pid)
        self.owner = str(owner)
        Atspi.init()
        self.desktop = Atspi.get_desktop(0)

    def active(self):
        return xdo("getactivewindow", check=False)

    def owns(self, window):
        return bool(window) and xdo("getwindowpid", window, check=False) == self.pid

    def dialogs(self):
        for app in children(self.desktop):
            if app.get_process_id() == int(self.pid):
                yield from children(app)

    def chooser(self, action):
        title = TITLES.get(action)
        active = self.active()
        if active == self.owner or not self.owns(active):
            return None
        actual = xdo("getwindowname", active, check=False)
        if actual not in TITLE_SET or (title is not None and title != actual):
            return None
        return active, actual

    def focus_entry(self, name, window, title):
        if name is None:
            self.key(window, "ctrl+l")

        def find():
            if self.active() != window:
                return None
            for dialog in self.dialogs():
                if dialog.get_name() != title:
                    continue
                for control in descendants(dialog):
                    if not with_state(
                        control, Atspi.StateType.SHOWING, Atspi.StateType.EDITABLE
                    ):
                        continue
                    if name is not None:
                        text = control.get_text_iface()
                        if text is None or text.get_text(0, -1) != name:
                            continue
                        if not with_state(control, Atspi.StateType.FOCUSED):
                            component = control.get_component_iface()
                            if component is not None:
                                component.grab_focus()
                            continue
                    elif not with_state(control, Atspi.StateType.FOCUSED):
                        continue
                    return control
            return None

        return wait_for(f"the owned {title!r} path entry", find)

    def key(self, window, key):
        if self.active() != window or not self.owns(window):
            raise RuntimeError("The owned GTK chooser lost focus before keyboard input")
        xdo("key", "--clearmodifiers", key)

    def accept(self, window, title, name):
        def find():
            if self.active() != window:
                return None
            for dialog in self.dialogs():
                if dialog.get_name() == title:
                    button = visible_button(dialog, name)
                    if button is not None:
                        return button
            return None

        button = wait_for(f"the owned GTK {name!r} button", find)
        self.invoke(window, button, name)

    def invoke(self, window, button, name):
        invoke = button.get_action_iface()
        if (
            self.active() != window
            or not self.owns(window)
            or invoke is None
            or not invoke.do_action(0)
        ):
            raise RuntimeError(f"Could not activate the native GTK {name} button")

    def replace_prompt(self, window):
        active = self.active()
        if active in (window, self.owner) or not self.owns(active):
            return None
        for dialog in self.dialogs():
            if not with_state(dialog, Atspi.StateType.SHOWING, Atspi.StateType.ACTIVE):
                continue
            button = visible_button(dialog, "Replace")
            if button is not None:
                return active, button
        return None

    def finished(self, window, chained):
        active = self.active()
        visible = xdo("search", "--onlyvisible", "--pid", self.pid, check=False).splitlines()
        if window in visible:
            return None
        if active == self.owner and self.owns(active):
            return True, False
        if chained and active != window and self.chooser("Save"):
            return False, True
        return None

    def drive(self, action, path, suggested):
        window, title = wait_for(
            f"the owned GTK {action} dialog", lambda: self.chooser(action), 12
        )
        print(f"Observed GTK {title!r} on X11 window {window}", file=sys.stderr)
        replaced = False
        if action == "Cancel":
            self.key(window, "Escape")
            input_method, confirmation = "keyboard", "escape"
        else:
            entry = self.focus_entry(suggested, window, title)
            editable = entry.get_editable_text_iface()
            if editable is None or not editable.set_text_contents(path):
                raise RuntimeError("GTK did not accept the Unicode fixture path")
            text = entry.get_text_iface()
            if text is None or not text.set_caret_offset(len(path)):
                raise RuntimeError("Could not position the cursor after the native chooser path")
            actual = text.get_text(0, -1)
            if actual != path and not (action == "Folder" and actual == path + "/"):
                raise RuntimeError("The native chooser returned a different fixture path")
            accept = "Save" if suggested is not None else "Open"
            self.accept(window, title, accept)
            input_method, confirmation = "gtk-editable-text", accept.lower() + "-button"
            if action == "Replace":
                prompt, button = wait_for(
                    "the owned GTK Replace prompt", lambda: self.replace_prompt(window)
                )
                self.invoke(prompt, button, "Replace")
                replaced = True

        try:
            returned, opened = wait_for(
                "the GTK chooser to close with focus restored",
                lambda: self.finished(window, action in ("Folder", "OpenForSave")),
            )
        except RuntimeError as error:
            active = self.active()
            title = xdo("getwindowname", active, check=False) if active else ""
            visible = xdo("search", "--onlyvisible", "--pid", self.pid, check=False)
            raise RuntimeError(
                f"{error}. Initial window {window}, active {active} {title!r}, owned visible {visible.splitlines()}"
            ) from error
        return {
            "action": action,
            "applicationPid": int(self.pid),
            "dialog": int(window),
            "owner": int(self.owner),
            "path": path,
            "input": input_method,
            "confirmation": confirmation,
            "returnedFocus": returned,
            "openedNext": opened,
            "replaceConfirmed": replaced,
        }


def main(args):
    if (
        sys.platform != "linux"
        or os.environ.get("GITHUB_ACTIONS") != "true"
        or os.environ.get("SWB_E2E_GTK_NATIVE_PICKERS") != "1"
        or os.environ.get("GDK_BACKEND") != "x11"
        or not os.environ.get("DISPLAY")
        or not os.environ.get("DBUS_SESSION_BUS_ADDRESS")
    ):
        raise RuntimeError("GTK picker automation requires the isolated Linux CI desktop")
    if len(args) not in (4, 5):
        raise RuntimeError("Expected application PID, owner, action, and path")
    pid, owner, action, path = args[:4]
    suggested = args[4] if len(args) == 5 else None
    if (
        int(pid) <= 0
        or int(owner) <= 0
        or action not in (*TITLES, "Cancel")
        or (path != "" if action == "Cancel" else not Path(path).is_absolute())
        or (action in ("Save", "Replace")) != (suggested is not None)
        or (action == "Folder" and not Path(path).is_dir())
        or (action == "Replace" and not Path(path).is_file())
    ):
        raise RuntimeError("Invalid GTK picker arguments")
    picker = Picker(pid, owner)
    if not picker.owns(owner):
        raise RuntimeError("The GTK owner window does not belong to the suite application")
    print(json.dumps(picker.drive(action, path, suggested), ensure_ascii=False))


if __name__ == "__main__":
    main(sys.argv[1:])
