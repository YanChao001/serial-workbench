import { useLayoutEffect, useState } from "react";
import type { Operation } from "@serial-workbench/contracts";
import type { HostConnection } from "@/lib/host-client";

export type LaunchScope = {
  connection: HostConnection;
  session: string;
  actionId: string;
  viewId?: string;
};

export type ViewWait = LaunchScope & {
  inputs: string;
  operation: Operation;
  range: { start: string; count: string };
};

export function sameLaunch(a: LaunchScope, b: LaunchScope) {
  return (
    a.connection === b.connection &&
    a.session === b.session &&
    a.actionId === b.actionId &&
    a.viewId === b.viewId
  );
}

// 关闭详情后仍能回工作台给设备发数据。只保留本次连接、同一归档与运行代次的接纳回执。
type PendingViews = {
  generation: string;
  archiveSha256: string;
  tasks: ViewWait[];
};
const receipts = new WeakMap<HostConnection, Map<string, PendingViews>>();

export function usePluginViewWaits(
  connection: HostConnection,
  packageId: string,
  generation: string,
  archiveSha256: string,
  sessions: readonly { key: string }[],
  actions: ReadonlyMap<string, unknown>,
) {
  const [tasks, setTasks] = useState<ViewWait[]>(() => {
    const previous = receipts.get(connection)?.get(packageId);
    if (
      previous?.generation !== generation ||
      previous.archiveSha256 !== archiveSha256
    )
      return [];
    return previous.tasks.filter(
      (item) =>
        actions.has(item.actionId) &&
        sessions.some((s) => s.key === item.session),
    );
  });

  useLayoutEffect(() => {
    setTasks((entries) => {
      const valid = entries.filter(
        (item) =>
          item.connection === connection &&
          actions.has(item.actionId) &&
          sessions.some((s) => s.key === item.session),
      );
      return valid.length === entries.length ? entries : valid;
    });
  }, [connection, actions, sessions]);

  useLayoutEffect(() => {
    if (!tasks.length) {
      receipts.get(connection)?.delete(packageId);
      return;
    }
    const packages =
      receipts.get(connection) ?? new Map<string, PendingViews>();
    packages.set(packageId, { generation, archiveSha256, tasks });
    receipts.set(connection, packages);
  }, [connection, packageId, generation, archiveSha256, tasks]);

  // 同一入口和会话只保留最近一次已接纳的任务。
  function update(launch: LaunchScope, next?: ViewWait) {
    setTasks((entries) => {
      const rest = entries.filter((item) => !sameLaunch(item, launch));
      return next
        ? [...rest, next]
        : rest.length === entries.length
          ? entries
          : rest;
    });
  }
  return { tasks, update };
}
