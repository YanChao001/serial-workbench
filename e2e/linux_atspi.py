"""Shared AT-SPI traversal and X11 controls for the isolated Linux desktop."""

import subprocess
import time

import gi

gi.require_version("Atspi", "2.0")
from gi.repository import Atspi, GLib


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
            # AT-SPI objects can disappear when a dialog or web view changes.
            pass
        time.sleep(0.1)
    raise RuntimeError(f"Timed out waiting for {description}")


def with_state(node, *states):
    current = node.get_state_set()
    return all(current.contains(state) for state in states)
