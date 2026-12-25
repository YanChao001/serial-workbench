export const zhRecovery = {
  "recovery.title": "启动故障恢复",
  "recovery.description": "应用无法读取原设置，已在隔离空间中启动。",
  "recovery.isolated": "启动问题",
  "recovery.noAction": "当前无需启动恢复。",
  "recovery.preserved": "原设置仍在应用数据目录中。恢复只重置客户端设置。",
  "recovery.archive": "上次恢复的原件归档：{id}",
  "recovery.diagnostics": "复制问题报告",
  "recovery.copied": "报告已复制，分享前请检查敏感信息。",
  "recovery.settings": "恢复默认设置",
  "recovery.schedule": "安排下次启动时恢复",
  "recovery.scheduleHint":
    "下次启动时先检查并归档原设置，再应用默认设置。若中断或替换失败，应用会尝试还原原件。",
  "recovery.preparing": "正在准备默认设置，原件仍保留…",
  "recovery.pending": "已安排恢复。下次启动时将归档原设置并应用默认设置。",
  "recovery.restart": "重新启动并应用恢复",
  "recovery.confirmTitle": "下次启动时恢复默认设置？",
  "recovery.confirmWithSettings":
    "当前设置暂不更改。下次启动时先归档原件，再恢复客户端默认设置。新版应用保存的设置不会被覆盖。",
  "recovery.confirm": "安排恢复，暂不重启",
} as const;

export type RecoveryMessages = Record<keyof typeof zhRecovery, string>;
