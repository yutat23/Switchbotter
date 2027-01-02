import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { api, inTauri, type DeviceList, type Scene } from "./api";
import { toDeviceItem } from "./devices";
import { historyIds, isHistoryDevice } from "./history";
import { statusQueue } from "./home";
import { CACHE, cacheCatalog, historyCatalog, type Prefs } from "./prefs";
import { useRecording } from "./useRecording";
import { useDeviceStatus } from "./status";

async function visible() {
  if (document.hidden) return false;
  if (!inTauri) return true;
  const win = getCurrentWindow();
  try {
    return await win.isVisible() && !(await win.isMinimized());
  } catch {
    return !document.hidden;
  }
}

/** デバイス・シーンの取得、表示中の自動更新と記録対象の同期。 */
export function useHomeData(prefs: Prefs, intervalMin: number, initialList?: DeviceList) {
  const verified = useRef(initialList);
  const [list, setList] = useState<DeviceList | null>(null);
  const [scenes, setScenes] = useState<Scene[]>([]);
  const [loading, setLoading] = useState(true);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const [listError, setListError] = useState<unknown>(null);
  const [sceneError, setSceneError] = useState<unknown>(null);
  const { store, statuses } = useDeviceStatus();
  const allDevices = useMemo(() => (list?.deviceList ?? []).map(toDeviceItem), [list]);
  const offlineDevices = useMemo(() => !list && listError
    ? historyCatalog().map(toDeviceItem).filter((d) => isHistoryDevice(d) && !prefs.hidden.includes(d.deviceId))
    : [], [list, listError, prefs.hidden]);
  const statusIds = useMemo(() => statusQueue(allDevices, prefs), [allDevices, prefs]);
  const historyTargets = useMemo(() => historyIds(allDevices, prefs), [allDevices, prefs]);
  const current = useRef({ prefs, list, statusIds, listError, sceneError });
  current.current = { prefs, list, statusIds, listError, sceneError };
  const refreshing = useRef(false);
  const lastAttempt = useRef(0);
  const session = useRef(0);
  const { configure, ...recording } = useRecording();
  const previouslyHidden = useRef(prefs.hidden);
  const { historyBusy } = recording;
  const retryHistory = () => {
    void configure(list ? historyTargets : undefined);
  };

  useEffect(() => {
    if (!list) {
      if (listError && !historyBusy) void configure();
      return;
    }
    store.setDevices(allDevices.filter((d) => !prefs.hidden.includes(d.deviceId)));
    if (historyBusy) return;
    const restored = previouslyHidden.current.filter((id) => !prefs.hidden.includes(id));
    previouslyHidden.current = prefs.hidden;
    const ready = configure(historyTargets);
    // 再表示した直後の測定値も保存できるように、対象の更新が済んでから取得する。
    if (restored.length) void ready.then(() => store.refresh(restored));
  }, [store, list, listError, allDevices, prefs.hidden, configure, historyBusy, historyTargets]);

  const refresh = useCallback(async (full: boolean) => {
    if (refreshing.current) return;
    const generation = session.current;
    const active = () => generation === session.current;
    refreshing.current = true;
    setLoading(true);
    const refreshDevices = async () => {
      try {
        let ids = current.current.statusIds;
        if (full || !current.current.list || current.current.listError != null) {
          // 連携直後は認証に使った応答を一度だけ利用する。手動更新では必ず再取得する。
          const devices = verified.current ?? await api.getDevices();
          if (!active()) return;
          verified.current = undefined;
          const { prefs } = current.current;
          const items = devices.deviceList.map(toDeviceItem);
          setList(devices);
          setListError(null);
          cacheCatalog(CACHE.list, devices);
          store.setDevices(items.filter((d) => !prefs.hidden.includes(d.deviceId)));
          store.syncCache();
          ids = statusQueue(items, prefs);
          await configure(historyIds(items, prefs));
        }
        if (!active()) return;
        await store.refresh(ids);
        if (active() && (!ids.length || ids.some((id) => store.snapshot()[id]?.data))) setLastUpdated(new Date());
      } catch (e) {
        if (active()) setListError(e);
      }
    };
    const refreshScenes = async () => {
      try {
        const result = await api.getScenes();
        if (!active()) return;
        setScenes(result);
        setSceneError(null);
        cacheCatalog(CACHE.scenes, result);
      } catch (e) {
        if (active()) setSceneError(e);
      }
    };
    try {
      const needsScenes = full || current.current.sceneError != null;
      await Promise.all([refreshDevices(), needsScenes && refreshScenes()]);
    } finally {
      if (active()) {
        lastAttempt.current = Date.now();
        refreshing.current = false;
        setLoading(false);
      }
    }
  }, [configure, store]);

  const loadAll = useCallback(() => refresh(true), [refresh]);
  const stop = useCallback(() => {
    session.current++;
    refreshing.current = false;
    store.reset();
  }, [store]);
  useEffect(() => stop, [stop]);

  useEffect(() => {
    let disposed = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      clearTimeout(timer);
      if (disposed || refreshing.current || document.hidden) return;
      const { list, statusIds, listError, sceneError } = current.current;
      const first = lastAttempt.current === 0;
      if (!first) {
        if (!intervalMin || (list && !statusIds.length && listError == null && sceneError == null)) return;
        const elapsed = Date.now() - lastAttempt.current;
        const remaining = intervalMin * 60_000 - elapsed;
        if (elapsed >= 0 && remaining > 0) {
          timer = setTimeout(tick, remaining);
          return;
        }
      }
      // 期限が来たときだけネイティブ側に問い合わせる。復帰時は期限切れならすぐに更新。
      if (!(await visible()) || disposed || document.hidden) return;
      await refresh(first);
      if (!disposed && !refreshing.current) void tick();
    };
    void tick();
    document.addEventListener("visibilitychange", tick);
    window.addEventListener("focus", tick);
    return () => {
      disposed = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", tick);
      window.removeEventListener("focus", tick);
    };
  }, [intervalMin, loading, refresh, statusIds.length]);

  return {
    store, statuses, list, scenes, allDevices, offlineDevices, loading, lastUpdated, listError, sceneError, loadAll,
    statusIds, ...recording, retryHistory, stop,
  };
}
