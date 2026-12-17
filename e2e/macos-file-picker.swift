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

private func relatedElement(_ element: AXUIElement, _ name: String) -> AXUIElement? {
    guard let value = attribute(element, name),
          CFGetTypeID(value) == AXUIElementGetTypeID() else { return nil }
    return unsafeBitCast(value, to: AXUIElement.self)
}

private func focusedElement(_ app: AXUIElement) -> AXUIElement? {
    relatedElement(app, "AXFocusedUIElement")
}

private func role(_ element: AXUIElement) -> String {
    attribute(element, "AXRole") as? String ?? ""
}

private func labels(_ element: AXUIElement) -> [String] {
    ["AXTitle", "AXDescription", "AXValue"].compactMap { attribute(element, $0) as? String }
}

private let panelRoles: Set<String> = ["AXWindow", "AXSheet", "AXDialog"]
private let fileEntryRoles: Set<String> = ["AXRow", "AXCell", "AXStaticText", "AXOutlineItem", "AXTextField"]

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
                        _ observe: () throws -> T?) throws -> T {
    let deadline = ProcessInfo.processInfo.systemUptime + seconds
    repeat {
        if let value = try observe() { return value }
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
    private var navigationConfirmations = 0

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
        guard let navigation = topLevel().first(where: { panel in
            walk(panel, includingPanels: false).contains { CFEqual($0, field) }
        }) else {
            throw PickerError("The Go to Folder field has no owned native panel")
        }
        // AppKit 可能先接纳路径补全；仅在同一字段、同一路径仍持有焦点时再次确认。
        let started = ProcessInfo.processInfo.systemUptime
        var confirmedCompletion = false
        try send(kVK_Return)
        navigationConfirmations += 1
        _ = try waitFor("Go to Folder to close") {
            guard self.isForeground else { return nil as Bool? }
            let closed = !self.topLevel().contains { CFEqual($0, navigation) }
            let focused = focusedElement(self.app)
            if closed && focused.map({ !CFEqual($0, field) }) == true { return true }
            if !closed && !confirmedCompletion,
               ProcessInfo.processInfo.systemUptime - started >= 1.5,
               focused.map({ CFEqual($0, field) }) == true,
               attribute(field, "AXValue") as? String == folderPath {
                try self.send(kVK_Return)
                self.navigationConfirmations += 1
                confirmedCompletion = true
            }
            return nil
        }
    }

    func select(_ name: String, in panel: Panel) throws {
        var requestedReveal = false
        var visibleFrame: CGRect?
        let row = try waitFor("the named file list entry " + name + " inside the visible panel") {
            guard self.isForeground, let panelBounds = self.bounds(panel.element) else {
                return nil as AXUIElement?
            }
            let matches = walk(panel.element, includingPanels: false).filter {
                fileEntryRoles.contains(role($0)) && labels($0).contains(name)
            }
            let positions = matches.compactMap { item -> (AXUIElement, CGRect, CGRect?)? in
                guard let rect = self.bounds(item) else { return nil }
                return (item, rect, self.listViewport(for: item, in: panelBounds))
            }
            // AppKit can expose a clipped row whose midpoint is still inside the list.
            for (item, rect, viewport) in positions {
                let area = viewport ?? panelBounds
                if rect.minY >= area.minY, rect.maxY <= area.maxY,
                   rect.midX >= area.minX, rect.midX < area.maxX {
                    // Re-read the row after AppKit finishes scrolling before posting a click.
                    guard visibleFrame == rect else {
                        visibleFrame = rect
                        return nil
                    }
                    return item
                }
            }
            visibleFrame = nil
            // A posted wheel event does not mean that the list moved. Reveal the matched
            // row first, then use the wheel only if the next observation is still clipped.
            if !requestedReveal, !matches.isEmpty {
                requestedReveal = true
                for match in matches {
                    var item = match
                    for _ in 0..<6 {
                        if AXUIElementPerformAction(item, "AXScrollToVisible" as CFString) == .success {
                            return nil
                        }
                        guard let parent = relatedElement(item, "AXParent"),
                              !CFEqual(parent, panel.element), role(parent) != "AXScrollArea" else { break }
                        item = parent
                    }
                }
            }
            for (_, rect, viewport) in positions {
                if let viewport, self.scroll(rect, into: viewport) { return nil }
            }
            return nil
        }
        try click(row, in: panel.element)
        _ = try waitFor("AppKit to select the entry " + name) {
            guard self.isForeground else { return nil as Bool? }
            return walk(panel.element, includingPanels: false).contains {
                fileEntryRoles.contains(role($0)) && labels($0).contains(name) && self.isSelected($0)
            } ? true : nil
        }
    }

    func listViewport(for entry: AXUIElement, in panel: CGRect) -> CGRect? {
        var item = entry
        for _ in 0..<10 {
            guard let parent = relatedElement(item, "AXParent") else { return nil }
            if role(parent) == "AXScrollArea", let frame = bounds(parent) {
                let viewport = panel.intersection(frame)
                if !viewport.isEmpty { return viewport }
            }
            if panelRoles.contains(role(parent)) { return nil }
            item = parent
        }
        return nil
    }

    func scroll(_ rect: CGRect, into viewport: CGRect) -> Bool {
        let lines: Int32
        if rect.maxY > viewport.maxY { lines = -4 }
        else if rect.minY < viewport.minY { lines = 4 }
        else { return false }
        guard isForeground, let event = CGEvent(scrollWheelEvent2Source: source, units: .line,
                                                wheelCount: 1, wheel1: lines, wheel2: 0, wheel3: 0) else {
            return false
        }
        let point = CGPoint(x: viewport.midX, y: viewport.midY)
        guard let move = CGEvent(mouseEventSource: source, mouseType: .mouseMoved,
                                 mouseCursorPosition: point, mouseButton: .left) else { return false }
        move.post(tap: .cgSessionEventTap)
        event.location = point
        event.post(tap: .cgSessionEventTap)
        return true
    }

    func isSelected(_ entry: AXUIElement) -> Bool {
        var item = entry
        for _ in 0..<6 {
            if attribute(item, "AXSelected") as? Bool == true { return true }
            guard let parent = relatedElement(item, "AXParent") else { return false }
            let selected = elements(parent, "AXSelectedChildren") + elements(parent, "AXSelectedRows")
                + elements(parent, "AXSelectedCells")
            if selected.contains(where: { CFEqual($0, item) }) { return true }
            // The filename label can be wrapped in a group inside its selectable row.
            guard fileEntryRoles.contains(role(parent)) || role(parent) == "AXGroup" else { return false }
            item = parent
        }
        return false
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

    func click(_ element: AXUIElement, in container: AXUIElement) throws {
        guard let target = bounds(element) else {
            throw PickerError("The native control does not have visible bounds")
        }
        let point = CGPoint(x: target.midX, y: target.midY)
        if let panelBounds = bounds(container), !panelBounds.contains(point) {
            throw PickerError("The control is outside the visible native panel")
        }
        try requireForeground()
        for kind in [CGEventType.leftMouseDown, .leftMouseUp] {
            guard let event = CGEvent(mouseEventSource: source, mouseType: kind,
                                      mouseCursorPosition: point, mouseButton: .left) else {
                throw PickerError("Could not construct the native mouse event")
            }
            event.setIntegerValueField(.mouseEventClickState, value: 1)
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
            try click(field, in: panel.element)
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
            // List view keeps the selected directory visible when the path has many ancestors.
            if suggested == nil { try send(kVK_ANSI_2, flags: .maskCommand) }
            try go(to: url.deletingLastPathComponent().path)
            if suggested == nil {
                try select(url.lastPathComponent, in: panel)
                input = "appkit-file-list"
            } else {
                try saveName(url.lastPathComponent, in: panel)
                input = "appkit-name-field"
            }
            _ = try waitFor("the owned " + panel.name + " button to become enabled") {
                self.isForeground && attribute(panel.accept, "AXEnabled") as? Bool == true ? true : nil
            }
            if action == "Save" {
                // The sheet can still be moving after path completion. Address its button directly.
                try press(panel.accept, name: panel.name)
            } else {
                // The overwrite prompt can block an AXPress call on the original Save button.
                try click(panel.accept, in: panel.element)
            }
            if action == "Replace" {
                let (prompt, replace) = try waitFor("the owned Replace confirmation") {
                    guard self.isForeground else { return nil as (AXUIElement, AXUIElement)? }
                    for prompt in self.topLevel() {
                        if let button = self.button("Replace", in: walk(prompt, includingPanels: false)),
                           attribute(button, "AXEnabled") as? Bool == true {
                            return (prompt, button)
                        }
                    }
                    return nil
                }
                try click(replace, in: prompt)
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
            "navigationConfirmations": navigationConfirmations,
        ]
    }

    func diagnostic() -> String {
        let windows = isForeground ? topLevel() : []
        let expectedName = path.isEmpty ? "" : URL(fileURLWithPath: path).lastPathComponent
        var visible: [String] = []
        for window in windows.prefix(5) {
            let nodes = walk(window, includingPanels: false)
            let controls: [String] = nodes
                .filter { ["AXButton", "AXTextField", "AXComboBox"].contains(role($0)) }
                .prefix(24)
                .map { role($0) + "=" + labels($0).joined(separator: "/") }
            var matchingEntries: [String] = []
            if !expectedName.isEmpty {
                for item in nodes.filter({ labels($0).contains(expectedName) }).prefix(4) {
                    let parent = relatedElement(item, "AXParent")
                    let parentRole = parent.map(role) ?? "unknown"
                    let selected = isSelected(item)
                    let frame = bounds(item).map { NSStringFromRect($0) } ?? "unknown"
                    let panelBounds = bounds(window)
                    let panelFrame = panelBounds.map { NSStringFromRect($0) } ?? "unknown"
                    let viewport = panelBounds.flatMap { listViewport(for: item, in: $0) }
                        .map { NSStringFromRect($0) } ?? "unknown"
                    matchingEntries.append("\(role(item)) in \(parentRole), selected=\(selected), frame=\(frame), panel=\(panelFrame), list=\(viewport)")
                }
            }
            let title = labels(window).joined(separator: "/")
            let controlsText = controls.joined(separator: ", ")
            let matchesText = matchingEntries.joined(separator: " | ")
            visible.append("\(role(window)) \(title) [\(controlsText)]; matches: \(matchesText)")
        }
        let panelsText = visible.joined(separator: " | ")
        return "Foreground owned: \(isForeground); AX panels: \(panelsText)"
    }
}

@main
struct MacFilePicker {
    private static func acceptsPickerInput(_ path: String, action: String, output: String, phase: String?) -> Bool {
        let directory = URL(fileURLWithPath: output).standardizedFileURL
        let target = URL(fileURLWithPath: path).standardizedFileURL
        let name = target.lastPathComponent
        if phase == "file-transfer" {
            guard action == "Open", ["zmodem-source.bin", "zmodem-prefix.bin"].contains(name) else { return false }
            return matchesFixture(target, in: directory, fixtures: "zmodem-picker-inputs")
        }
        guard phase == "chart-automated" else { return false }
        guard (action == "Open" && name == "reference-mdf4.zip") ||
                (action == "Open" && name == "reference-theme.zip") ||
                (action == "Folder" && name == "图表回放") else { return false }
        let fixtures = "chart-picker-inputs"
        return matchesFixture(target, in: directory, fixtures: fixtures)
    }

    private static func matchesFixture(_ target: URL, in directory: URL, fixtures: String) -> Bool {
        let name = target.lastPathComponent
        let expected = directory.appendingPathComponent(fixtures, isDirectory: true)
        let resolvedTarget = directory.resolvingSymlinksInPath()
            .appendingPathComponent(fixtures, isDirectory: true)
            .appendingPathComponent(name)
        return target.deletingLastPathComponent().path == expected.path &&
            target.resolvingSymlinksInPath().path == resolvedTarget.path
    }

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
        let phase = env["STARTER_E2E_PHASE"]
        let selection: (actions: [String], hostedOutputKey: String?)
        switch phase {
        case "offline-fixture":
            selection = (["Open", "OpenForSave", "Folder", "Save", "Replace", "Cancel"], nil)
        case "recorded-peer", "replay-transmit", "replay-readonly":
            selection = (["Folder", "Cancel"], nil)
        case "device-tls":
            selection = (["Open", "Save"], "STARTER_E2E_DEVICE_TLS_DIR")
        case "protocol-learning":
            selection = (["Save", "Cancel"], "STARTER_E2E_MARKETPLACE_DIR")
        case "device-files":
            selection = (["Open", "Cancel"], "STARTER_E2E_MARKETPLACE_DIR")
        case "file-transfer":
            selection = (["Open", "Folder", "Save", "Cancel"], "STARTER_E2E_FILE_TRANSFER_DIR")
        case "firmware":
            selection = (["Open"], "STARTER_E2E_DATA_ROOT")
        case "chart-automated":
            selection = (["Open", "Folder", "Save", "Cancel"], "STARTER_E2E_CHART_DIR")
        default:
            selection = ([], nil)
        }
        guard args.count == 3 || args.count == 4,
              let pid = pid_t(args[0]), pid > 0,
              String(pid) == env["STARTER_E2E_APP_PID"],
              selection.actions.contains(args[1]),
              (args[1] == "Cancel" ? args[2].isEmpty : args[2].hasPrefix("/")),
              (["Save", "Replace"].contains(args[1])) == (args.count == 4) else {
            throw PickerError("Expected the suite phase, application PID, picker action and an absolute fixture path")
        }
        if let outputKey = selection.hostedOutputKey {
            guard env["RUNNER_ENVIRONMENT"] == "github-hosted",
                  let output = env[outputKey], output.hasPrefix("/"),
                  args[1] == "Cancel" ||
                    URL(fileURLWithPath: args[2]).standardizedFileURL.deletingLastPathComponent().path ==
                    URL(fileURLWithPath: output).standardizedFileURL.path ||
                    acceptsPickerInput(args[2], action: args[1], output: output, phase: phase) else {
                throw PickerError("Native picker paths must be inside the hosted suite output directory")
            }
            if phase == "file-transfer" && args[1] == "Folder" {
                let target = URL(fileURLWithPath: args[2])
                let expected = URL(fileURLWithPath: output).resolvingSymlinksInPath()
                    .appendingPathComponent("ymodem-in", isDirectory: true)
                guard target.lastPathComponent == "ymodem-in",
                      target.resolvingSymlinksInPath().path == expected.path else {
                    throw PickerError("Expected the YMODEM receive folder inside the fixture output")
                }
            }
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
