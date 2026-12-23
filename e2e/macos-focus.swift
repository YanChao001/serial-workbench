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
    clickItem(items[0], frame: frame, owner: target, target: target)
}

@MainActor
private func clickDockItem(_ target: NSRunningApplication, executable: URL) {
    let docks = NSRunningApplication.runningApplications(withBundleIdentifier: "com.apple.dock")
    guard docks.count == 1, let dock = docks.first,
          dock.bundleURL?.path == "/System/Library/CoreServices/Dock.app" else {
        fail("Cannot verify the system Dock")
    }
    // The AX owner is Dock. Identify this unbundled test application by executable, never by title.
    let path = executable.resolvingSymlinksInPath().path
    let instances = NSWorkspace.shared.runningApplications.filter {
        $0.executableURL?.resolvingSymlinksInPath().path == path
    }
    guard instances.count == 1, instances.first?.processIdentifier == target.processIdentifier else {
        fail("The virtual workbench process is not unique")
    }
    let app = AXUIElementCreateApplication(dock.processIdentifier)
    _ = AXUIElementSetMessagingTimeout(app, 1.0)
    let icons = elements(app, "AXChildren").filter { role($0) == "AXList" }
        .flatMap { elements($0, "AXChildren") }
        .filter { attribute($0, "AXSubrole") as? String == kAXApplicationDockItemSubrole }
    let candidates = icons.filter {
        guard let url = attribute($0, "AXURL") as? URL, url.isFileURL else { return false }
        return url.resolvingSymlinksInPath().path == path
    }
    guard candidates.count == 1, let item = candidates.first,
          attribute(item, kAXIsApplicationRunningAttribute) as? Bool == true,
          let frame = elementBounds(item) else {
        fail("Expected one running Dock icon for the test executable; matched \(candidates.count) of \(icons.count)")
    }
    clickItem(item, frame: frame, owner: dock, target: target)
}

@MainActor
private func clickItem(_ item: AXUIElement, frame: CGRect,
                       owner: NSRunningApplication, target: NSRunningApplication) {
    let point = CGPoint(x: frame.midX, y: frame.midY)
    let system = AXUIElementCreateSystemWide()
    var hit: AXUIElement?
    var hitPid: pid_t = 0
    guard AXUIElementCopyElementAtPosition(system, Float(point.x), Float(point.y), &hit) == .success,
          let hit, AXUIElementGetPid(hit, &hitPid) == .success, hitPid == owner.processIdentifier,
          CFEqual(hit, item), !owner.isTerminated, !target.isTerminated, !IsSecureEventInputEnabled() else {
        fail("The selected icon is not the verified topmost target")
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
        fail("Cannot construct the icon click")
    }
    for event in [down, up] {
        event.setIntegerValueField(.mouseEventClickState, value: 1)
        event.post(tap: .cgSessionEventTap)
    }
    restore.post(tap: .cgSessionEventTap)
    print(hitPid)
}

// Keep AX references for this run. Titles, window order and bounds cannot identify overlapping views.
private func windowID(_ window: AXUIElement, in known: inout [AXUIElement]) -> Int {
    if let index = known.firstIndex(where: { CFEqual($0, window) }) {
        return index + 1
    }
    known.append(window)
    return known.count
}

@MainActor
private func focusedWindow(_ app: AXUIElement, target: NSRunningApplication) -> AXUIElement {
    guard !target.isTerminated,
          NSWorkspace.shared.frontmostApplication?.processIdentifier == target.processIdentifier,
          let window = relatedElement(app, "AXFocusedWindow") else {
        fail("The workbench lost foreground focus")
    }
    return window
}

private func writeReply(_ receipt: [String: Any]) {
    guard var bytes = try? JSONSerialization.data(withJSONObject: receipt) else {
        fail("Cannot encode the accessibility receipt")
    }
    bytes.append(0x0A)
    FileHandle.standardOutput.write(bytes)
}

private func matchedName(_ control: AXUIElement, expected: String) -> String? {
    ["AXTitle", "AXDescription"].compactMap { attribute(control, $0) as? String }
        .first(where: { $0 == expected })
}

@MainActor
private func requireForeground(_ target: NSRunningApplication) {
    guard !target.isTerminated,
          NSWorkspace.shared.frontmostApplication?.processIdentifier == target.processIdentifier,
          !IsSecureEventInputEnabled() else { fail("Lost the owned foreground workbench") }
}

@MainActor
private func press(_ action: String, app: AXUIElement, target: NSRunningApplication,
                   draftName: String? = nil) {
    let key: Int
    let flags: CGEventFlags
    switch action {
    case "Device", "F4": key = kVK_F4; flags = .maskSecondaryFn
    case "Receive": key = kVK_F6; flags = [.maskShift, .maskSecondaryFn]
    case "Search": key = kVK_ANSI_F; flags = [.maskCommand, .maskShift]
    case "Draft": key = kVK_F6; flags = .maskSecondaryFn
    case "DraftEnd": key = kVK_RightArrow; flags = [.maskCommand, .maskSecondaryFn, .maskNumericPad]
    case "Tilde": key = kVK_ANSI_N; flags = .maskAlternate
    case "ComposeA": key = kVK_ANSI_A; flags = []
    case "DeleteBackward": key = kVK_Delete; flags = []
    case "Escape": key = kVK_Escape; flags = []
    case "Home": key = kVK_Home; flags = .maskSecondaryFn
    case "End": key = kVK_End; flags = .maskSecondaryFn
    case "ArrowLeft": key = kVK_LeftArrow; flags = [.maskSecondaryFn, .maskNumericPad]
    case "ArrowRight": key = kVK_RightArrow; flags = [.maskSecondaryFn, .maskNumericPad]
    default: fail("Unknown focus action")
    }
    requireForeground(target)
    // Start WebKit accessibility before the first shortcut. Address only this test PID.
    let initial = focusedElement(app)
    let code = CGKeyCode(key)
    guard let source = CGEventSource(stateID: .combinedSessionState),
          let down = CGEvent(keyboardEventSource: source, virtualKey: code, keyDown: true),
          let up = CGEvent(keyboardEventSource: source, virtualKey: code, keyDown: false)
    else { fail("Cannot construct the keyboard event pair") }
    down.flags = flags
    up.flags = flags
    if let draftName {
        guard let initial, role(initial) == "AXTextArea",
              matchedName(initial, expected: draftName) != nil,
              let current = focusedElement(app), CFEqual(current, initial) else {
            fail("Expected the focused workbench draft before \(action)")
        }
    }
    requireForeground(target)
    down.postToPid(target.processIdentifier)
    Thread.sleep(forTimeInterval: 0.12)
    up.postToPid(target.processIdentifier)
}

@MainActor
private func observeChart(_ app: AXUIElement, target: NSRunningApplication) {
    var known: [AXUIElement] = []
    while let request = readLine() {
        let window = focusedWindow(app, target: target)
        let handle = windowID(window, in: &known)
        let prefix = "press "
        if request.hasPrefix(prefix) {
            let key = String(request.dropFirst(prefix.count))
            guard ["Home", "ArrowRight", "End", "ArrowLeft", "F4"].contains(key),
                  handle == (key == "F4" ? 2 : 1) else { fail("Unexpected chart shortcut or window") }
            press(key, app: app, target: target)
            writeReply(["pid": target.processIdentifier, "key": key])
            continue
        }
        let slider = request == "main Frame cursor"
        guard slider || request == "secondary Choose device" else { fail("Unknown chart control") }
        let expected = slider ? "Frame cursor" : "Choose device"
        let roles = slider ? ["AXSlider"] : ["AXComboBox", "AXPopUpButton"]
        guard handle == (slider ? 1 : 2) else { fail("Unexpected chart window") }
        let deadline = ProcessInfo.processInfo.systemUptime + 7
        while true {
            if let control = focusedElement(app),
               let nativeRole = attribute(control, "AXRole") as? String, roles.contains(nativeRole),
               let name = matchedName(control, expected: expected) {
                var receipt: [String: Any] = ["pid": target.processIdentifier, "handle": handle,
                                              "role": nativeRole, "name": name, "hasFocus": true]
                // Read values only from the identified slider. Drafts and other controls stay private.
                if slider {
                    if let value = attribute(control, "AXValue"), CFGetTypeID(value) == CFNumberGetTypeID() {
                        receipt["index"] = value
                    }
                    if let text = attribute(control, "AXValueDescription") as? String, !text.isEmpty {
                        receipt["text"] = text
                    }
                }
                if let current = focusedElement(app), CFEqual(current, control),
                   CFEqual(window, focusedWindow(app, target: target)) {
                    writeReply(receipt)
                    break
                }
            }
            guard ProcessInfo.processInfo.systemUptime < deadline else { fail("Missing chart focus on \(expected)") }
            Thread.sleep(forTimeInterval: 0.08)
        }
    }
}

@MainActor
private func observePluginWindows(_ app: AXUIElement, target: NSRunningApplication) {
    var known: [AXUIElement] = []
    func id(_ window: AXUIElement) -> String { String(windowID(window, in: &known)) }
    while let request = readLine() {
        let fields = request.split(separator: " ", maxSplits: 1)
        guard fields.count == 2, let count = Int(fields[0]), (1...2).contains(count) else {
            fail("Expected a plugin count and title")
        }
        let title = String(fields[1])
        let owner = focusedWindow(app, target: target)
        let deadline = ProcessInfo.processInfo.systemUptime + 7
        while true {
            let windows = elements(app, "AXWindows").filter {
                role($0) == "AXWindow" && attribute($0, "AXMinimized") as? Bool == false
            }
            let plugins = windows.filter { attribute($0, "AXTitle") as? String == title }
            guard CFEqual(owner, focusedWindow(app, target: target)),
                  !plugins.contains(where: { CFEqual(owner, $0) }) else {
                fail("Focus moved during the plugin title update")
            }
            // Two workbenches are open. Neither plugin may replace or take focus from its owner.
            if windows.count == count + 2, plugins.count == count,
               windows.contains(where: { CFEqual(owner, $0) }) {
                let ids = plugins.map(id).sorted()
                guard Set(ids).count == count else { fail("Duplicate plugin window identity") }
                writeReply(["owner": id(owner), "windows": ids, "title": title, "accessible": plugins.count])
                break
            }
            guard ProcessInfo.processInfo.systemUptime < deadline else {
                fail("Expected \(count) plugin windows titled \(title), matched \(plugins.count) of \(windows.count)")
            }
            Thread.sleep(forTimeInterval: 0.08)
        }
    }
}

@main
struct WorkbenchFocus {
    @MainActor
    static func main() {
        let env = ProcessInfo.processInfo.environment
        let args = CommandLine.arguments
        guard env["RUNNER_ENVIRONMENT"] == "github-hosted", env["GITHUB_ACTIONS"] == "true",
              env["STARTER_E2E_VIRTUAL_ONLY"] == "1",
              args.count >= 2, let pid = pid_t(env["STARTER_E2E_APP_PID"] ?? ""), pid > 0,
              let binary = env["STARTER_E2E_BINARY"],
              let target = NSRunningApplication(processIdentifier: pid),
              let executable = target.executableURL,
              executable.resolvingSymlinksInPath() == URL(fileURLWithPath: binary).resolvingSymlinksInPath()
        else { fail("Expected the isolated virtual workbench") }

        guard AXIsProcessTrusted() else { fail("This CI session cannot inspect accessibility") }
        let app = AXUIElementCreateApplication(pid)
        _ = AXUIElementSetMessagingTimeout(app, 1.0)
        if env["STARTER_E2E_PHASE"] == "plugin-windows", args.count == 2, args[1] == "PluginWindows" {
            observePluginWindows(app, target: target)
            return
        }
        guard env["STARTER_E2E_PHASE"] == "macos-restore",
              CGPreflightPostEventAccess(), !IsSecureEventInputEnabled() else {
            fail("Expected the isolated restore phase with input access")
        }
        if args[1] == "ChartFocus", args.count == 2 {
            observeChart(app, target: target)
            return
        }
        if args[1] == "MenuBar", args.count == 2 {
            clickStatusItem(app, target: target)
            return
        }
        if args[1] == "Dock", args.count == 2 {
            clickDockItem(target, executable: executable)
            return
        }
        let editsDraft = ["DraftEnd", "Tilde", "ComposeA", "DeleteBackward"].contains(args[1])
        guard args.count == 3, editsDraft || ["Device", "Receive", "Search", "Draft", "Escape"].contains(args[1]) else {
            fail("Expected a focus action and control name")
        }
        press(args[1], app: app, target: target, draftName: editsDraft ? args[2] : nil)

        let deadline = ProcessInfo.processInfo.systemUptime + 7
        var lastRole = "none"
        repeat {
            requireForeground(target)
            if let control = focusedElement(app) {
                lastRole = role(control)
                // Only match a known label. Never collect AXValue (it can contain the draft).
                if let name = matchedName(control, expected: args[2]),
                   !editsDraft || lastRole == "AXTextArea",
                   args[1] != "Escape" || lastRole == "AXButton",
                   args[1] != "Search" || lastRole == "AXTextField",
                   let current = focusedElement(app), CFEqual(current, control) {
                    requireForeground(target)
                    let receipt: [String: Any] = ["pid": pid, "action": args[1], "role": lastRole,
                                                  "name": name, "hasFocus": true]
                    writeReply(receipt)
                    return
                }
            }
            Thread.sleep(forTimeInterval: 0.08)
        } while ProcessInfo.processInfo.systemUptime < deadline
        fail("Missing macOS focus on \(args[2]) after \(args[1]), last role \(lastRole)")
    }
}
