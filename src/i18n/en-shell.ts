import type { zhShell } from "./zh-shell";

export const enShell = {
  "errors.INPUT_TOO_LONG": "Input too long. Shorten it and retry.",
  "errors.AUTOSTART_ERROR":
    "Could not change launch-at-login settings. Check system permissions.",
  "errors.UPDATE_CANDIDATE_CHANGED":
    "The update has changed. Check again and confirm the version to install.",
  "errors.UPDATE_BUSY": "An update is running. Try again later.",
  "errors.WINDOW_ERROR": "Window operation failed. Retry.",
  "updates.restartDescription":
    "Restarting closes all windows. Save unfinished work first.",
  "commands.title": "Quick actions",
  "commands.search": "Search pages and actions",
  "commands.description":
    "Search pages and actions; use arrow keys to select and Enter to run.",
  "commands.empty": "No matching actions",
  "commands.selectionChanged":
    "The action or target changed. Use ↑ or ↓, edit the search, or click to select again.",
  "commands.open": "Quick actions",
  "commands.shortcuts": "Keyboard shortcuts",
  "commands.shortcutSearch": "Search keyboard shortcuts",
  "commands.shortcutNavigation":
    "Use ↑ ↓ to browse editable shortcuts. Enter edits a single match.",
  "commands.shortcutResult": "One match. {name}, {key}",
  "commands.shortcutResults": "{count} matching shortcuts",
  "commands.shortcutEmpty": "No matching shortcuts",
  "commands.shortcutInactive":
    "Previous binding disabled. Reserved for {name}.",
  "commands.shortcutConflict": "Shortcut is shared by multiple actions",
  "commands.shortcutSend": "Send draft",
  "commands.shortcutMenu": "Context menu",
  "commands.shortcutMenuScope":
    "Session tabs and receive data. In the log, press Enter and use Up or Down to choose a record.",
  "commands.shortcutComment": "Toggle mixed input comments",
  "commands.shortcutCommentScope":
    "Current line or selection in the send editor",
  "commands.shortcutEditing": "Text editing",
  "commands.shortcutSendContext": "Send editor in Text, Line or HEX mode",
  "commands.shortcutUnassigned": "Unassigned",
  "commands.shortcutRemove": "Remove shortcut",
  "commands.shortcutEdit": "Change",
  "commands.shortcutChange": "Change shortcut for {name}",
  "commands.shortcutUnsupported":
    "Unsupported shortcut. Use F1–F12, or Ctrl (⌘ on Mac) or Alt with Enter, a letter, digit, comma, period or slash. You can also hold Shift.",
  "commands.shortcutPress": "Press a shortcut",
  "commands.shortcutTaken": "Already used by {name}",
  "commands.shortcutDefault": "Use default",
  "commands.globalSend": "Global send shortcut",
  "commands.globalSendOff": "Off",
  "commands.globalSendScope":
    "Send the current draft while another app is in front. Hiding to the tray pauses it. Reloading or quitting turns the shortcut off.",
  "commands.globalSendDisable": "Disable",
  "commands.globalSendSystemOpen": "Open system shortcut settings",
  "commands.globalSendSystemHelp":
    "Change this shortcut in your desktop’s shortcut settings.",
  "commands.globalSendSystemFailed":
    "The shortcut settings could not be opened. Try again.",
  "commands.globalSendPending": "Waiting for the system…",
  "commands.globalSendCancelled": "Shortcut registration was cancelled.",
  "commands.globalSendConflict":
    "The system, another app, or another workbench window may be using this shortcut. Try another combination.",
  "commands.globalSendUnavailable":
    "This desktop session cannot register a global shortcut. You can use the send editor shortcut.",
  "commands.globalSendFailed":
    "The system could not update the global shortcut. Try again.",
  "commands.groupNavigation": "Pages",
  "commands.groupAppearance": "Appearance",
  "commands.groupWindow": "Window",
  "commands.groupHelp": "Help",
  "commands.groupTools": "Tools",
  "commands.openingWindow": "Opening window…",
  "commands.recoveringMainWindow": "Moving main window…",
  "commands.openWindow": "Open other window",
  "commands.recoverMainWindow": "Move main window to primary display",
  "commands.findWindow": "Recover window",
  "commands.copyLink": "Copy link",
  "commands.checkUpdates": "Check for updates now",
  "commands.copyDiagnostics": "Collect and copy diagnostics",
  "layout.sidebar": "Navigation",
  "layout.toggleSidebar": "Toggle sidebar",
  "layout.expandSidebar": "Expand sidebar",
  "layout.collapseSidebar": "Collapse sidebar",
  "layout.expandSidebarWide": "Expand sidebar in wider windows",
  "layout.collapseSidebarWide": "Collapse sidebar in wider windows",
  "layout.resizeSidebar": "Resize sidebar",
  "layout.resetSidebarWidth": "Reset sidebar width",
  "desktop.title": "Desktop integration",
  "desktop.settingsTitle": "Windows & startup",
  "desktop.browserOnly":
    "These settings require the desktop app. Your browser manages window size and position.",
  "desktop.description":
    "Manage launch at login, background behavior and windows.",
  "desktop.autostartUnavailable":
    "Launch at login is unavailable in this build.",
  "desktop.autostartReadFailed": "Could not read the launch-at-login state.",
  "desktop.autostartMismatch":
    "The system kept a different setting. The switch shows the current state.",
  "desktop.autostart": "Launch at login",
  "desktop.autostartDescription":
    "Start the app when the current user signs in",
  "desktop.background": "Run in background after closing",
  "desktop.backgroundDescription":
    "With a tray available, closing hides the window. Reopen or quit from the tray.",
  "desktop.tray": "System tray",
  "desktop.trayUnavailable":
    "The system tray is unavailable. Closing this window won’t hide it in the background.",
  "desktop.notifications": "System notifications",
  "desktop.notificationsDescription":
    "Test the same sound as background alerts without sending device data. Your system may ask for permission.",
  "desktop.notificationPending": "Checking permission…",
  "desktop.testNotification": "Send test notification",
  "desktop.testNotificationBody": "This is a test notification.",
  "desktop.notificationRequested":
    "Test notification requested. If it is missing or silent, check system notifications, mute and Do Not Disturb.",
  "desktop.notificationFailed":
    "Test notification failed. Check system notification settings and try again.",
  "desktop.notificationDenied":
    "Notification permission was not granted. Allow notifications in system settings and try again.",
  "desktop.windows": "Multiple windows",
  "desktop.windowsDescription":
    "Switch to the other window if it’s open. Both windows share language and theme. Each remembers whether the menu bar is visible and the sidebar is collapsed.",
  "desktop.openWindowFailed":
    "Could not open or switch to the other window. Try again.",
  "desktop.recoverWindowFailed":
    "Could not move the main window to the primary display. Try again.",
  "diagnostics.title": "Diagnostics & recovery",
  "diagnostics.description":
    "View runtime status and diagnostic reports, or resolve startup settings problems. Reports are not uploaded automatically, and recovery preserves the original files.",
  "diagnostics.details": "Report and logs",
  "diagnostics.copy": "Copy diagnostics",
  "diagnostics.copied": "Diagnostics copied",
  "diagnostics.save": "Save diagnostics JSON",
  "diagnostics.saved": "Diagnostics saved",
  "diagnostics.refresh": "Refresh diagnostics",
  "diagnostics.preview": "Diagnostics preview",
  "diagnostics.previousReport": "Refresh failed. Showing the previous report.",
  "diagnostics.logs":
    "Copy and save use the same preview. Review it before sharing.",
  "diagnostics.collected": "Collected",
  "diagnostics.version": "App version",
  "diagnostics.system": "System and architecture",
  "diagnostics.preferences": "Runtime preferences",
  "diagnostics.revision": "Revision {revision}",
  "diagnostics.notIncluded": "Not included",
  "diagnostics.logTail": "Redacted logs",
  "diagnostics.included": "Included",
  "diagnostics.empty": "No entries",
  "diagnostics.unavailable": "Unavailable",
  "diagnostics.refreshing": "Refreshing. The previous report is shown below.",
  "updates.title": "Application updates",
  "updates.browserOnly":
    "Update checks and installation require the desktop app.",
  "updates.description":
    "Check for new versions and choose when to download and install.",
  "updates.installConfirmTitle": "Save before installing",
  "updates.installVersions": "Update from {current} to {target}.",
  "updates.installConfirmDescription":
    "Installation rechecks local activity and unsaved work in all windows. The Windows installer closes the app and may restart it. Portable apps become installed apps. Download from releases to stay portable.",
  "updates.check": "Check for updates",
  "updates.refreshStatus": "Refresh status",
  "updates.refreshFailed":
    "Couldn’t read local update status. Try refreshing again later.",
  "updates.checking": "Checking…",
  "updates.latest": "Up to date",
  "updates.available": "Version {version} is available",
  "updates.current": "Current version: {version}",
  "updates.install": "Download and install",
  "updates.downloading": "Downloading {progress}",
  "updates.statusUnknown":
    "Installation status is unknown. Verify the current version before checking again.",
  "updates.installing": "Installing…",
  "updates.installed": "Update installed. Restart to apply it.",
  "updates.restart": "Restart app",
  "updates.restartVersion": "Version {version} takes effect after restart.",
  "updates.requestingRestart": "Requesting restart…",
  "updates.releaseNotes": "Release notes",
  "updates.releaseNotesTitle": "Release notes · {version}",
  "updates.noReleaseNotes": "No notes for this version.",
  "updates.notConfigured":
    "In-app updates unavailable. Check version history for new versions.",
  "updates.configuration": "Update preferences",
  "updates.desktopOnly": "Desktop only",
  "updates.autoCheck": "Check for updates on startup",
  "updates.autoCheckHint":
    "Off by default. Once saved, this can check online during this session and on future launches. Downloads and installation still require confirmation.",
  "updates.startupAvailable":
    "Version {version} is available in Settings → Updates.",
  "updates.releases": "Version history",
  "updates.lastChecked": "Last successful check: {time}",
  "updates.idle": "Updates not checked yet",
  "updates.checkTimeout":
    "Check timed out. Check your connection and retry, or download from version history.",
  "updates.feedUnavailable":
    "No update information yet. Retry later or find installers in version history.",
  "updates.platformUnavailable":
    "No package for your system and installation type. Check version history.",
  "updates.hostRecoveryRequired":
    "Quit and reopen the current installation of Serial Workbench, then check for updates again.",
  "updates.endpoint": "Update source",
  "updates.unavailable": "Unavailable",
  "updates.autoInactive":
    "Automatic checks are unavailable. You can turn off the saved startup preference.",
  "updates.keyMissing": "Update source or verification not configured.",
  "errors.VALIDATION": "Invalid input. Check and retry.",
  "errors.CONFLICT":
    "Another window changed this data. Refresh and merge your changes.",
  "errors.SETTINGS_CONFLICT": "Another window updated settings. Retry.",
  "errors.NOT_FOUND": "Data no longer exists",
  "errors.IO": "Could not read or write application data",
  "errors.UPDATE_NOT_CONFIGURED":
    "Automatic updates not enabled. Check releases for new versions.",
  "errors.UPDATE": "Update operation failed",
  "errors.UNSUPPORTED": "Unavailable on this platform",
  "errors.INTERNAL": "Application error. See diagnostics.",
  "navGroup.experience": "Workspace",
  "navGroup.system": "System",
  "navContext.browse": "Navigation",
  "navContext.location": "Current location",
  "navContext.commands": "Quick actions",
  "nativeError.clipboardWriteFailed": "Could not copy. Try again.",
  "nativeError.busy": "Too many operations are running. Try again shortly.",
  "lifecycle.resolveDescription":
    "Some items need your attention. Cancel to return, or discard the items below to continue.",
  "lifecycle.scopeDescription": "Save or discard changes before continuing.",
  "lifecycle.installTitle": "Review before installing",
  "lifecycle.installChanged":
    "Local activity changed. Review it before installing.",
  "lifecycle.installDetails": "Review sessions and tasks",
  "lifecycle.installSession": "Session {number}",
  "lifecycle.installIdle": "No active sessions or unfinished tasks remain.",
  "lifecycle.installActivity":
    "Local activity · Active sessions {sessions} · Unfinished tasks {tasks}",
  "lifecycle.installUnavailable":
    "Local session and task status could not be verified.",
  "lifecycle.installDescription":
    "Installing closes local sessions and may interrupt recordings, transfers or plugin tasks. Cancel this installation to keep them running.",
  "lifecycle.installLater": "Install later",
  "lifecycle.continueInstall": "Continue installation",
  "lifecycle.title": "Unfinished work",
  "lifecycle.retryTitle": "Window close protection unavailable",
  "lifecycle.description":
    "{action} All {count} windows must be ready to continue.",
  "lifecycle.closeWork": "Save or finish your work before closing this window.",
  "lifecycle.quitWork": "Save or finish your work before quitting the app.",
  "lifecycle.restartWork":
    "Save or finish your work before restarting the app.",
  "lifecycle.updateWork":
    "Save or finish your work before installing the update.",
  "lifecycle.save": "Save and continue",
  "lifecycle.discard": "Discard and continue",
  "lifecycle.cancelling": "Waiting for cancellation to be confirmed…",
  "lifecycle.saving": "Saving…",
  "lifecycle.executing": "All windows are ready. Running the action…",
  "lifecycle.waiting":
    "This window is ready. Waiting for the others; you can still cancel the action.",
  "nativeError.userCancelled": "Cancelled. Your unsaved work is preserved.",
  "nav.diagnostics": "Diagnostics & recovery",
  "studio.settingsWorkspace": "Window & workspace",
  "shell.title": "Serial Workbench",
  "shell.description": "Your workspace is ready.",
  "shell.empty": "Workspace features have not been added yet.",
  "shell.diagnostics": "Diagnostics and recovery",
  "shell.diagnosticsDescription":
    "View runtime status, application logs and settings recovery tools.",
  "native.required": "This feature requires the desktop app",
  "native.description": "Use this feature in the Serial Workbench desktop app.",
  "markdown.table": "Markdown table",
  "markdown.blockedImage": "External image blocked",
  "markdown.taskCompleted": "Completed Markdown task",
  "markdown.taskPending": "Incomplete Markdown task",
  "common.pageCount": "{from}–{to} of {total}",
  "common.previous": "Previous",
  "common.next": "Next",
} satisfies Record<keyof typeof zhShell, string>;
