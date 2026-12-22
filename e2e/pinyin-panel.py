#!/usr/bin/python3
"""Observe the real libpinyin candidate table on the private IBus session."""

import json
import os

import gi

gi.require_version("IBus", "1.0")
from gi.repository import GLib, IBus


def candidates(panel, table, visible):
    if visible and table.get_number_of_candidates():
        text = table.get_candidate(0).get_text()
        print(json.dumps(text), flush=True)
    else:
        hidden(panel)


def hidden(panel):
    print("null", flush=True)


def main():
    if (
        os.environ.get("GITHUB_ACTIONS") != "true"
        or os.environ.get("RUNNER_ENVIRONMENT") != "github-hosted"
        or os.environ.get("SWB_E2E_ATSPI") != "1"
        or os.environ.get("STARTER_E2E_VIRTUAL_ONLY") != "1"
        or not os.environ.get("DBUS_SESSION_BUS_ADDRESS")
    ):
        raise RuntimeError("Expected the isolated virtual desktop")
    IBus.init()
    bus = IBus.Bus.new()
    panel = IBus.PanelService.new(bus.get_connection())
    panel.connect("update-lookup-table", candidates)
    panel.connect("hide-lookup-table", hidden)
    if bus.request_name(IBus.SERVICE_PANEL, 0) != 1:
        raise RuntimeError("The private IBus panel name is unavailable")
    print('"ready"', flush=True)
    GLib.MainLoop().run()


if __name__ == "__main__":
    main()
