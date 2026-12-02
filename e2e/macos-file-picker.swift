// SPDX-License-Identifier: Apache-2.0
import AppKit
import ApplicationServices
import Carbon
import CoreGraphics

private struct PickerError: LocalizedError {
    let errorDescription: String?

    init(_ message: String) {
        errorDescription = message
    }
}

private func attribute(_ element: AXUIElement, _ name: String) -> CFTypeRef? {
    var value: CFTypeRef?
    guard AXUIElementCopyAttributeValue(element, name as CFString, &value) == .success else {
        return nil
    }
    return value
}

private func elements(_ element: AXUIElement, _ name: String) -> [AXUIElement] {
    attribute(element, name) as? [AXUIElement] ?? []
}

private func focusedElement(_ app: AXUIElement) -> AXUIElement? {
    guard let value = attribute(app, "AXFocusedUIElement"),
          CFGetTypeID(value) == AXUIElementGetTypeID() else { return nil }
    return unsafeBitCast(value, to: AXUIElement.self)
}

private func role(_ element: AXUIElement) -> String {
    attribute(element, "AXRole") as? String ?? ""
}

private func labels(_ element: AXUIElement) -> [String] {
    ["AXTitle", "AXDescription", "AXValue"].compactMap { attribute(element, $0) as? String }
}

private let panelRoles: Set<String> = ["AXWindow", "AXSheet", "AXDialog"]

private func walk(
    _ root: AXUIElement, includingPanels: Bool, depth: Int = 14
) -> [AXUIElement] {
    let kind = role(root)
    guard depth > 0, kind != "AXWebArea" else { return [] }
    let children = elements(root, "AXChildren") + elements(root, "AXSheets")
    return [root] + children.flatMap { child -> [AXUIElement] in
        if !includingPanels && panelRoles.contains(role(child)) { return [] }
        return walk(child, includingPanels: includingPanels, depth: depth - 1)
    }
}

private func waitFor<T>(_ description: String, seconds: TimeInterval = 7,
                        _ observe: () -> T?) throws -> T {
    let deadline = ProcessInfo.processInfo.systemUptime + seconds
    repeat {
        if let value = observe() { return value }
        Thread.sleep(forTimeInterval: 0.08)
    } while ProcessInfo.processInfo.systemUptime < deadline
    throw PickerError("Timed out waiting for " + description)
}

private struct Panel {
    let element: AXUIElement
    let cancel: AXUIElement
    let accept: AXUIElement
    let name: String
}

@MainActor
private final class Picker {
    let pid: pid_t
    let app: AXUIElement
    let source: CGEventSource
    let action: String
    let path: String
    let suggested: String?

    init(pid: pid_t, action: String, path: String, suggested: String?) throws {
        guard let source = CGEventSource(stateID: .combinedSessionState) else {
            throw PickerError("Could not create the native keyboard source")
        }
        self.pid = pid
        self.app = AXUIElementCreateApplication(pid)
        self.source = source
        self.action = action
        self.path = path
        self.suggested = suggested
        _ = AXUIElementSetMessagingTimeout(app, 1.0)
    }

    var isForeground: Bool {
        NSWorkspace.shared.frontmostApplication?.processIdentifier == pid
    }

    func requireForeground() throws {
        if !isForeground {
            throw PickerError("The owned workbench is no longer the foreground application")
        }
    }

    func topLevel() -> [AXUIElement] {
        elements(app, "AXWindows").flatMap { walk($0, includingPanels: true) }
            .filter { panelRoles.contains(role($0)) }
    }

    func button(_ name: String, in nodes: [AXUIElement]) -> AXUIElement? {
        nodes.first { role($0) == "AXButton" && labels($0).contains(name) }
    }

    func panels() -> [Panel] {
        guard isForeground else { return [] }
        return topLevel().compactMap { element in
            let buttons = walk(element, includingPanels: false).filter { role($0) == "AXButton" }
            guard let cancel = button("Cancel", in: buttons) else { return nil }
            for name in ["Save", "Open", "Choose", "Select"] {
                if let accept = button(name, in: buttons) {
                    return Panel(element: element, cancel: cancel, accept: accept, name: name)
                }
            }
            return nil
        }
    }

    func send(_ key: Int, flags: CGEventFlags = []) throws {
        try requireForeground()
        for down in [true, false] {
            guard let event = CGEvent(keyboardEventSource: source, virtualKey: CGKeyCode(key),
                                      keyDown: down) else {
                throw PickerError("Could not construct the native keyboard event")
            }
            event.flags = flags
            event.post(tap: .cgSessionEventTap)
        }
    }

    func press(_ element: AXUIElement, name: String) throws {
        try requireForeground()
        guard attribute(element, "AXEnabled") as? Bool == true,
              AXUIElementPerformAction(element, "AXPress" as CFString) == .success else {
            throw PickerError("Could not press the owned native " + name + " button")
        }
    }

    func paste(_ text: String, into field: AXUIElement) throws {
        try requireForeground()
        guard let focused = focusedElement(app), CFEqual(focused, field) else {
            throw PickerError("The owned native file field does not have focus")
        }
        let pasteboard = NSPasteboard.general
        _ = pasteboard.clearContents()
        guard pasteboard.setString(text, forType: .string) else {
            throw PickerError("Could not stage the Unicode fixture path")
        }
        try send(kVK_ANSI_A, flags: .maskCommand)
        try send(kVK_ANSI_V, flags: .maskCommand)
        _ = try waitFor("the Unicode path in the native field") {
            self.isForeground && (attribute(field, "AXValue") as? String) == text ? true : nil
        }
    }

    func go(to directory: String) throws {
        let folderPath = directory.hasSuffix("/") ? directory : directory + "/"
        let previous = focusedElement(app)
        try send(kVK_ANSI_G, flags: [.maskCommand, .maskShift])
        let field = try waitFor("the owned Go to Folder field") {
            guard self.isForeground, let current = focusedElement(self.app),
                  ["AXTextField", "AXComboBox"].contains(role(current)),
                  previous.map({ !CFEqual($0, current) }) ?? true else { return nil as AXUIElement? }
            return current
        }
        try paste(folderPath, into: field)
        try send(kVK_Return)
        _ = try waitFor("Go to Folder to close") {
            guard self.isForeground else { return nil as Bool? }
            return focusedElement(self.app).map { !CFEqual($0, field) } == true ? true : nil
        }
    }

    func select(_ name: String, in panel: Panel) throws {
        let fileRoles: Set<String> = ["AXRow", "AXCell", "AXStaticText", "AXOutlineItem", "AXTextField"]
        let row = try waitFor("the named file list entry " + name) {
            guard self.isForeground else { return nil as AXUIElement? }
            return walk(panel.element, includingPanels: false).first { item in
                fileRoles.contains(role(item))
                    && labels(item).contains(name)
                    && self.bounds(item) != nil
            }
        }
        try click(row, in: panel)
        _ = try waitFor("the file selection confirmation to become enabled") {
            self.isForeground && attribute(panel.accept, "AXEnabled") as? Bool == true ? true : nil
        }
    }

    func bounds(_ element: AXUIElement) -> CGRect? {
        guard let p = attribute(element, "AXPosition"), let s = attribute(element, "AXSize"),
              CFGetTypeID(p) == AXValueGetTypeID(), CFGetTypeID(s) == AXValueGetTypeID() else {
            return nil
        }
        var point = CGPoint.zero
        var size = CGSize.zero
        guard AXValueGetValue(unsafeBitCast(p, to: AXValue.self), .cgPoint, &point),
              AXValueGetValue(unsafeBitCast(s, to: AXValue.self), .cgSize, &size),
              size.width > 0, size.height > 0 else { return nil }
        return CGRect(origin: point, size: size)
    }

    func click(_ element: AXUIElement, in panel: Panel) throws {
        guard let target = bounds(element) else {
            throw PickerError("The native control does not have visible bounds")
        }
        let point = CGPoint(x: target.midX, y: target.midY)
        if let panelBounds = bounds(panel.element), !panelBounds.contains(point) {
            throw PickerError("The control is outside the visible native panel")
        }
        try requireForeground()
        for kind in [CGEventType.leftMouseDown, .leftMouseUp] {
            guard let event = CGEvent(mouseEventSource: source, mouseType: kind,
                                      mouseCursorPosition: point, mouseButton: .left) else {
                throw PickerError("Could not construct the native mouse event")
            }
            event.post(tap: .cgSessionEventTap)
        }
    }

    func saveName(_ name: String, in panel: Panel) throws {
        guard let suggested else { throw PickerError("Missing suggested filename") }
        let suggestedFile = suggested as NSString
        let suggestedStem = suggestedFile.deletingPathExtension
        let (field, visibleName) = try waitFor("the native save name field") {
            guard self.isForeground else { return nil as (AXUIElement, String)? }
            for item in walk(panel.element, includingPanels: false) where role(item) == "AXTextField" {
                if let value = attribute(item, "AXValue") as? String,
                   value == suggested || value == suggestedStem {
                    return (item, value)
                }
            }
            return nil
        }
        try requireForeground()
        if focusedElement(app).map({ CFEqual($0, field) }) != true {
            try click(field, in: panel)
        }
        _ = try waitFor("the focused save name field") {
            focusedElement(self.app).map { CFEqual($0, field) } == true ? true : nil
        }
        let file = name as NSString
        let keepsHiddenExtension = visibleName == suggestedStem && file.pathExtension == suggestedFile.pathExtension
        try paste(keepsHiddenExtension ? file.deletingPathExtension : name, into: field)
    }

    func drive() throws -> [String: Any] {
        let panel = try waitFor("the owned native " + action + " panel", seconds: 12) {
            self.panels().first { panel in
                self.action == "Cancel" || (panel.name == "Save") == (self.suggested != nil)
            }
        }
        let input: String
        var replaced = false
        if action == "Cancel" {
            try press(panel.cancel, name: "Cancel")
            input = "appkit-button"
        } else {
            let url = URL(fileURLWithPath: path)
            try go(to: url.deletingLastPathComponent().path)
            if suggested == nil {
                try select(url.lastPathComponent, in: panel)
                input = "appkit-file-list"
            } else {
                try saveName(url.lastPathComponent, in: panel)
                input = "appkit-name-field"
            }
            try press(panel.accept, name: panel.name)
            if action == "Replace" {
                let replace = try waitFor("the owned Replace confirmation") {
                    guard self.isForeground else { return nil as AXUIElement? }
                    for prompt in self.topLevel() where !CFEqual(prompt, panel.element) {
                        if let button = self.button("Replace", in: walk(prompt, includingPanels: false)) {
                            return button
                        }
                    }
                    return nil
                }
                try press(replace, name: "Replace")
                replaced = true
            }
        }

        let closed = try waitFor("the owned chooser to close") {
            guard self.isForeground else { return nil as (Bool, Bool)? }
            let panels = self.panels()
            guard !panels.contains(where: { CFEqual($0.element, panel.element) }) else { return nil }
            if panels.isEmpty { return (true, false) }
            if ["Folder", "OpenForSave"].contains(self.action) && panels.contains(where: { $0.name == "Save" }) {
                return (false, true)
            }
            return nil
        }
        return [
            "action": action, "applicationPid": pid, "dialog": String(CFHash(panel.element)),
            "owner": pid, "path": path, "input": input,
            "confirmation": action == "Cancel" ? "cancel-button" : panel.name.lowercased() + "-button",
            "returnedFocus": closed.0, "openedNext": closed.1, "replaceConfirmed": replaced,
        ]
    }

    func diagnostic() -> String {
        let windows = isForeground ? topLevel() : []
        let visible = windows.prefix(5).map { window in
            let controls = walk(window, includingPanels: false)
                .filter { ["AXButton", "AXTextField", "AXComboBox"].contains(role($0)) }
                .prefix(24)
                .map { role($0) + "=" + labels($0).joined(separator: "/") }
            return role(window) + " " + labels(window).joined(separator: "/") + " [" + controls.joined(separator: ", ") + "]"
        }
        return "Foreground owned: " + String(isForeground) + "; AX panels: " + visible.joined(separator: " | ")
    }
}

@main
struct MacFilePicker {
    @MainActor
    static func run(_ args: [String]) throws -> [String: Any] {
        let env = ProcessInfo.processInfo.environment
        guard env["GITHUB_ACTIONS"] == "true", env["SWB_E2E_MACOS_NATIVE_PICKERS"] == "1" else {
            throw PickerError("Native macOS picker automation requires an isolated CI desktop")
        }
        let trusted = AXIsProcessTrusted()
        let post = CGPreflightPostEventAccess()
        guard trusted && post else {
            throw PickerError("macOS session lacks native input access. Accessibility: \(trusted), event posting: \(post)")
        }
        if args == ["--check"] { return ["accessibility": trusted, "eventPosting": post] }
        guard env["STARTER_E2E_PHASE"] == "offline-fixture",
              args.count == 3 || args.count == 4,
              let pid = pid_t(args[0]), pid > 0,
              String(pid) == env["STARTER_E2E_APP_PID"],
              ["Open", "OpenForSave", "Folder", "Save", "Replace", "Cancel"].contains(args[1]),
              (args[1] == "Cancel" ? args[2].isEmpty : args[2].hasPrefix("/")),
              (["Save", "Replace"].contains(args[1])) == (args.count == 4) else {
            throw PickerError("Expected the suite phase, application PID, picker action and an absolute fixture path")
        }
        var isDirectory: ObjCBool = false
        if args[1] == "Folder" || args[1] == "Replace" {
            guard FileManager.default.fileExists(atPath: args[2], isDirectory: &isDirectory),
                  isDirectory.boolValue == (args[1] == "Folder") else {
                throw PickerError("The expected native picker source does not exist")
            }
        }
        let picker = try Picker(pid: pid, action: args[1], path: args[2], suggested: args.count == 4 ? args[3] : nil)
        do {
            return try picker.drive()
        } catch {
            FileHandle.standardError.write(Data((picker.diagnostic() + "\n").utf8))
            throw error
        }
    }

    @MainActor
    static func main() {
        do {
            let receipt = try run(Array(CommandLine.arguments.dropFirst()))
            let data = try JSONSerialization.data(withJSONObject: receipt)
            FileHandle.standardOutput.write(data)
            FileHandle.standardOutput.write(Data("\n".utf8))
        } catch {
            FileHandle.standardError.write(Data((error.localizedDescription + "\n").utf8))
            exit(1)
        }
    }
}
