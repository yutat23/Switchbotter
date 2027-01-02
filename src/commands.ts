import { useCallback, useEffect, useRef, useState } from "react";
import { api, isAccountError, isRecord, type Scene, type Status } from "./api";
import { hasKnownState, isGroupableDevice, rememberLightMode, type DeviceItem } from "./devices";
import { useI18n } from "./i18n";
import type { Prefs } from "./prefs";
import { limitConcurrency } from "./queue";
import type { StatusMap, StatusStore } from "./status";

export type GroupCommandBuilder = (
  device: DeviceItem,
  status: Status,
) => { command: string; parameter?: unknown; patch?: Status } | null;

export type RunFn = (id: string, command: string, parameter?: unknown, patch?: Status,
  physical?: boolean, commandType?: string) => Promise<boolean>;

const uncertain = (error: unknown) => isRecord(error)
  && ["network", "parse", "http", "invalidResponse"].includes(String(error.code));

export function groupMembers(ids: string[], devices: Map<string, DeviceItem>, hidden: Set<string>) {
  return [...new Set(ids)].flatMap((id) => {
    const d = devices.get(id);
    return d && !hidden.has(id) && isGroupableDevice(d) ? [d] : [];
  });
}

/** お気に入りのグループでも、非表示の機器にはアクセスしない。 */
export function panelTargets(devices: DeviceItem[], prefs: Prefs) {
  const favorites = new Set(prefs.favorites);
  const hidden = new Set(prefs.hidden);
  const byId = new Map(devices.map((d) => [d.deviceId, d]));
  for (const group of prefs.groups) {
    if (!favorites.has(group.id)) continue;
    for (const d of groupMembers(group.deviceIds, byId, hidden)) favorites.add(d.deviceId);
  }
  return devices.filter((d) => favorites.has(d.deviceId) && !hidden.has(d.deviceId));
}

export function groupState(members: DeviceItem[], statuses: StatusMap) {
  const failed = members.filter((d) => statuses[d.deviceId]?.error != null);
  const waiting = members.some((d) => !statuses[d.deviceId]?.data);
  return { failed, waiting };
}

/** 同じメンバーを含む別グループ、個別タイルからの二重送信も防ぐ。 */
export function useCommands(store: StatusStore, notify: (msg: string, tone?: "info" | "error") => void) {
  const { t, err } = useI18n();
  const active = useRef(new Set<string>());
  const [busy, setBusy] = useState(new Set<string>());
  const [schedule] = useState(() => limitConcurrency(3));
  useEffect(() => () => active.current.clear(), []);

  const reserve = useCallback((ids: string[]) => {
    if (ids.some((id) => active.current.has(id))) return false;
    ids.forEach((id) => active.current.add(id));
    setBusy(new Set(active.current));
    return true;
  }, []);
  const release = useCallback((ids: string[]) => {
    ids.forEach((id) => active.current.delete(id));
    setBusy(new Set(active.current));
  }, []);

  const send = useCallback(async (id: string, command: string, parameter: unknown, patch?: Status, physical = true, type = "command") => {
    await api.sendCommand(id, command, parameter, type);
    if (!active.current.has(id)) return;
    if (physical) {
      if (command === "setColor" || command === "setColorTemperature") {
        rememberLightMode(id, command === "setColor" ? "color" : "temp");
      }
      store.afterCommand(id, patch);
    }
  }, [store]);

  const run = useCallback<RunFn>(async (id, command, parameter = "default", patch, physical, type) => {
    if (!reserve([id])) return false;
    try {
      await send(id, command, parameter, patch, physical, type);
      return active.current.has(id);
    } catch (e) {
      // 通信が途中で切れた場合は実行されたか不明。再送せずに施錠状態だけを確認する。
      if (!active.current.has(id)) return false;
      if (patch?.lockState && uncertain(e)) {
        store.afterCommand(id, patch);
      }
      notify(err(e));
      return false;
    } finally {
      release([id]);
    }
  }, [reserve, release, send, notify, err, store]);

  const runGroup = async (groupId: string, targets: DeviceItem[], build: GroupCommandBuilder) => {
    const jobs = targets.flatMap((d) => {
      const entry = store.snapshot()[d.deviceId];
      if (!isGroupableDevice(d) || !entry?.data || entry.error != null || !hasKnownState(d, entry.data)) return [];
      const cmd = build(d, entry.data);
      return cmd ? [{ d, cmd }] : [];
    });
    const ids = [groupId, ...jobs.map(({ d }) => d.deviceId)];
    if (!jobs.length || !reserve(ids)) return;
    let accountError: unknown;
    try {
      const results = await Promise.allSettled(jobs.map(({ d, cmd }) => schedule(async () => {
        if (!active.current.has(groupId) || !store.hasDevice(d.deviceId)) return;
        if (accountError) throw accountError;
        const latest = store.snapshot()[d.deviceId];
        if (!latest?.data || latest.error != null || (d.kind === "bot" && latest.data.deviceMode !== "switchMode")) {
          throw { code: "statusUnavailable" };
        }
        try {
          await send(d.deviceId, cmd.command, cmd.parameter ?? "default", cmd.patch);
        } catch (error) {
          if (isAccountError(error)) accountError = error;
          throw error;
        }
      })));
      const errors = results.flatMap((result, i) => result.status === "rejected"
        ? [`${jobs[i].d.deviceName} · ${err(result.reason)}`] : []);
      if (errors.length) notify(t("grp.failed", { n: errors.length, total: jobs.length, detail: errors[0] }));
    } finally {
      release(ids);
    }
  };

  const runScene = async (scene: Scene) => {
    if (!reserve([scene.sceneId])) return;
    try {
      await api.executeScene(scene.sceneId);
      if (!active.current.has(scene.sceneId)) return;
      store.afterScene();
      notify(t("home.sceneDone", { name: scene.sceneName }), "info");
    } catch (e) {
      if (!active.current.has(scene.sceneId)) return;
      if (uncertain(e)) store.afterScene();
      notify(err(e));
    } finally {
      release([scene.sceneId]);
    }
  };

  return { busy, run, runGroup, runScene };
}
