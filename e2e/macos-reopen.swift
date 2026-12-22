import AppKit
import Carbon

// Only address the suite-owned process. Do not find or launch an app by name.
guard CommandLine.arguments.count == 3,
      let pid = pid_t(CommandLine.arguments[1]), pid > 0,
      let app = NSRunningApplication(processIdentifier: pid),
      let executable = app.executableURL,
      executable.resolvingSymlinksInPath() == URL(fileURLWithPath: CommandLine.arguments[2]).resolvingSymlinksInPath()
else { fatalError("Unexpected E2E process") }

let reopen = NSAppleEventDescriptor(
    eventClass: AEEventClass(kCoreEventClass),
    eventID: AEEventID(kAEReopenApplication),
    targetDescriptor: NSAppleEventDescriptor(processIdentifier: pid),
    returnID: AEReturnID(kAutoGenerateReturnID),
    transactionID: AETransactionID(kAnyTransactionID)
)
_ = try reopen.sendEvent(options: [.waitForReply, .neverInteract], timeout: 5)
