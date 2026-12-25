import type { RecoveryMessages } from "./zh-recovery";

export const enRecovery = {
  "recovery.title": "Startup recovery",
  "recovery.description":
    "The app started in an isolated workspace because it could not load your settings.",
  "recovery.isolated": "Startup problem",
  "recovery.noAction": "Startup recovery is not needed.",
  "recovery.preserved":
    "Your original settings are preserved. Recovery resets only client settings.",
  "recovery.archive": "Original files from the last recovery: {id}",
  "recovery.diagnostics": "Copy problem report",
  "recovery.copied":
    "Report copied. Check for sensitive information before sharing.",
  "recovery.settings": "Restore default settings",
  "recovery.schedule": "Schedule for next startup",
  "recovery.scheduleHint":
    "At the next startup, the app checks and archives the originals before applying defaults. If interrupted or unsuccessful, it tries to restore the originals.",
  "recovery.preparing":
    "Preparing defaults. Your original settings are preserved…",
  "recovery.pending":
    "Recovery scheduled. The app will archive your settings and apply defaults at the next startup.",
  "recovery.restart": "Restart and apply recovery",
  "recovery.confirmTitle": "Restore defaults at the next startup?",
  "recovery.confirmWithSettings":
    "Your settings stay in place for now. At the next startup, the app archives the originals before applying defaults. Settings saved by a newer version will not be overwritten.",
  "recovery.confirm": "Schedule without restarting",
} satisfies RecoveryMessages;
