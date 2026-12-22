// SPDX-License-Identifier: Apache-2.0
import AppKit
import Carbon
import CoreGraphics
import ApplicationServices

private func fail(_ message: String) -> Never {
    FileHandle.standardError.write(Data((message + "\n").utf8))
    exit(1)
}

@MainActor
private func clickStatusItem(_ app: AXUIElement, target: NSRunningApplication) {
    guard let extras = relatedElement(app, "AXExtrasMenuBar") else {
        fail("Missing the workbench status bar")
    }
    let items = elements(extras, "AXChildren").filter { role($0) == "AXMenuBarItem" }
    guard items.count == 1, let frame = elementBounds(items[0]) else {
        fail("Expected one visible workbench status item, found \(items.count)")
    }
    let point = CGPoint(x: frame.midX, y: frame.midY)
    let system = AXUIElementCreateSystemWide()
    var hit: AXUIElement?
    var owner: pid_t = 0
    guard AXUIElementCopyElementAtPosition(system, Float(point.x), Float(point.y), &hit) == .success,
          let hit, AXUIElementGetPid(hit, &owner) == .success, owner == target.processIdentifier,
          CFEqual(hit, items[0]), !target.isTerminated, !IsSecureEventInputEnabled() else {
        fail("The status item is not the owned, topmost menu target")
    }
    // tray-icon handles mouseUp. AXPress alone would not exercise this path.
    guard let source = CGEventSource(stateID: .combinedSessionState),
          let original = CGEvent(source: nil)?.location,
          let restore = CGEvent(mouseEventSource: source, mouseType: .mouseMoved,
                                mouseCursorPosition: original, mouseButton: .left),
          let down = CGEvent(mouseEventSource: source, mouseType: .leftMouseDown,
                             mouseCursorPosition: point, mouseButton: .left),
          let up = CGEvent(mouseEventSource: source, mouseType: .leftMouseUp,
                           mouseCursorPosition: point, mouseButton: .left) else {
        fail("Cannot construct menu bar click")
    }
    for event in [down, up] {
        event.setIntegerValueField(.mouseEventClickState, value: 1)
        event.post(tap: .cgSessionEventTap)
    }
    restore.post(tap: .cgSessionEventTap)
    print(owner)
}

@main
struct WorkbenchFocus {
    @MainActor
    static func main() {
        let env = ProcessInfo.processInfo.environment
        let args = CommandLine.arguments
        guard env["RUNNER_ENVIRONMENT"] == "github-hosted", env["GITHUB_ACTIONS"] == "true",
              env["STARTER_E2E_PHASE"] == "macos-restore", env["STARTER_E2E_VIRTUAL_ONLY"] == "1",
              args.count >= 2, let pid = pid_t(env["STARTER_E2E_APP_PID"] ?? ""), pid > 0,
              let binary = env["STARTER_E2E_BINARY"],
              let target = NSRunningApplication(processIdentifier: pid),
              let executable = target.executableURL,
              executable.resolvingSymlinksInPath() == URL(fileURLWithPath: binary).resolvingSymlinksInPath()
        else { fail("Expected the isolated virtual workbench") }

        guard AXIsProcessTrusted(), CGPreflightPostEventAccess(), !IsSecureEventInputEnabled() else {
            fail("This CI session cannot inspect accessibility and post keyboard events")
        }
        let app = AXUIElementCreateApplication(pid)
        _ = AXUIElementSetMessagingTimeout(app, 1.0)
        if args[1] == "MenuBar", args.count == 2 {
            clickStatusItem(app, target: target)
            return
        }
        guard args.count == 3 else { fail("Missing control name") }
        let key: Int
        let flags: CGEventFlags
        switch args[1] {
        case "Device": key = kVK_F4; flags = .maskSecondaryFn
        case "Receive": key = kVK_F6; flags = [.maskShift, .maskSecondaryFn]
        case "Search": key = kVK_ANSI_F; flags = [.maskCommand, .maskShift]
        case "Draft": key = kVK_F6; flags = .maskSecondaryFn
        case "Escape": key = kVK_Escape; flags = []
        default: fail("Unknown focus action")
        }
        func requireForeground() {
            guard !target.isTerminated, NSWorkspace.shared.frontmostApplication?.processIdentifier == pid,
                  !IsSecureEventInputEnabled() else { fail("Lost the owned foreground workbench") }
        }
        requireForeground()
        // Start WebKit accessibility before the first shortcut. Address only this test PID.
        _ = focusedElement(app)
        let code = CGKeyCode(key)
        guard let source = CGEventSource(stateID: .combinedSessionState),
              let down = CGEvent(keyboardEventSource: source, virtualKey: code, keyDown: true),
              let up = CGEvent(keyboardEventSource: source, virtualKey: code, keyDown: false)
        else { fail("Cannot construct the keyboard event pair") }
        down.flags = flags
        up.flags = flags
        requireForeground()
        down.postToPid(pid)
        Thread.sleep(forTimeInterval: 0.12)
        up.postToPid(pid)

        let deadline = ProcessInfo.processInfo.systemUptime + 7
        var lastRole = "none"
        repeat {
            requireForeground()
            if let control = focusedElement(app) {
                lastRole = role(control)
                // Only match a known label. Never collect AXValue (it can contain the draft).
                let names = ["AXTitle", "AXDescription"].compactMap { attribute(control, $0) as? String }
                if let name = names.first(where: { $0 == args[2] }),
                   args[1] != "Escape" || lastRole == "AXButton",
                   args[1] != "Search" || lastRole == "AXTextField",
                   let current = focusedElement(app), CFEqual(current, control) {
                    requireForeground()
                    let receipt: [String: Any] = ["pid": pid, "action": args[1], "role": lastRole,
                                                  "name": name, "hasFocus": true]
                    guard let bytes = try? JSONSerialization.data(withJSONObject: receipt) else {
                        fail("Cannot encode the focus receipt")
                    }
                    FileHandle.standardOutput.write(bytes)
                    return
                }
            }
            Thread.sleep(forTimeInterval: 0.08)
        } while ProcessInfo.processInfo.systemUptime < deadline
        fail("Missing macOS focus on \(args[2]) after \(args[1]), last role \(lastRole)")
    }
}
