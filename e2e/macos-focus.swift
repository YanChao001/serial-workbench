// SPDX-License-Identifier: Apache-2.0
import AppKit
import Carbon
import CoreGraphics
import ApplicationServices

private func fail(_ message: String) -> Never {
    FileHandle.standardError.write(Data((message + "\n").utf8))
    exit(1)
}

@main
struct WorkbenchFocus {
    @MainActor
    static func main() {
        let env = ProcessInfo.processInfo.environment
        let args = CommandLine.arguments
        guard env["RUNNER_ENVIRONMENT"] == "github-hosted", env["GITHUB_ACTIONS"] == "true",
              env["STARTER_E2E_PHASE"] == "macos-restore", env["STARTER_E2E_VIRTUAL_ONLY"] == "1",
              args.count == 3, let pid = pid_t(env["STARTER_E2E_APP_PID"] ?? ""), pid > 0,
              let binary = env["STARTER_E2E_BINARY"],
              let target = NSRunningApplication(processIdentifier: pid),
              let executable = target.executableURL,
              executable.resolvingSymlinksInPath() == URL(fileURLWithPath: binary).resolvingSymlinksInPath()
        else { fail("Expected the isolated virtual workbench") }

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
        guard AXIsProcessTrusted(), CGPreflightPostEventAccess(), !IsSecureEventInputEnabled() else {
            fail("This CI session cannot inspect accessibility and post keyboard events")
        }
        let app = AXUIElementCreateApplication(pid)
        _ = AXUIElementSetMessagingTimeout(app, 1.0)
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
