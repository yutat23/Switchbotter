import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { api, inTauri, type DeviceList, type Recording, type Scene } from "./api";
import { toDeviceItem } from "./devices";
import { historyIds } from "./history";
import { statusQueue } from "./home";
import { CACHE, cacheCatalog, type Prefs } from "./prefs";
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
export function useHomeData(prefs: Prefs, intervalMin: number) {
  const [list, setList] = useState<DeviceList | null>(null);
  const [scenes, setScenes] = useState<Scene[]>([]);
  const [loading, setLoading] = useState(true);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const [listError, setListError] = useState<unknown>(null);
  const [sceneError, setSceneError] = useState<unknown>(null);
  const [historyError, setHistoryError] = useState<unknown>(null);
  const [saveError, setSaveError] = useState<unknown>(null);
  const [recording, setRecording] = useState<Recording>();
  const [historyBusy, setHistoryBusy] = useState(false);
  const { store, statuses } = useDeviceStatus();
  const allDevices = useMemo(() => (list?.deviceList ?? []).map(toDeviceItem), [list]);
  const statusIds = useMemo(() => statusQueue(allDevices, prefs), [allDevices, prefs]);
  const historyTargets = useMemo(() => historyIds(allDevices, prefs), [allDevices, prefs]);
  const current = useRef({ prefs, list, statusIds });
  current.current = { prefs, list, statusIds };
  const refreshing = useRef(false);
  const lastAttempt = useRef(0);
  const session = useRef(0);
  const configured = useRef<{ key: string; done: Promise<void> }>();

  // 初回は状態取得よりも先に設定する。並び替えだけではファイルに書き込まない。
  const configure = useCallback((targets?: string[]) => {
    const ids = targets?.slice().sort();
    const key = JSON.stringify(ids ?? null);
    if (configured.current?.key === key) return configured.current.done;
    const done = api.configureHistory(undefined, ids).then((saved) => {
      if (configured.current?.done !== done) return;
      // 一覧取得の遅い応答で、その後に変更したスイッチを巻き戻さない。
      setRecording((current) => current ? { ...saved, background: current.background } : saved);
      setHistoryError(null);
    }).catch((e) => {
      if (configured.current?.done === done) {
        configured.current = undefined;
        setHistoryError(e);
      }
    });
    configured.current = { key, done };
    return done;
  }, []);

  const changeHistoryBg = async (enabled: boolean) => {
    if (historyBusy) return;
    setHistoryBusy(true);
    try {
      // 保存済みの対象には触れない。保存エラーは一覧の再同期では消さない。
      setRecording(await api.configureHistory(enabled));
      setSaveError(null);
    } catch (e) {
      setSaveError(e);
    } finally {
      setHistoryBusy(false);
    }
  };

  const retryHistory = () => {
    setHistoryError(null);
    void configure(list ? historyTargets : undefined);
  };

  useEffect(() => {
    if (!list) {
      if (listError && !historyBusy) void configure();
      return;
    }
    store.setDevices(allDevices.filter((d) => !prefs.hidden.includes(d.deviceId)));
    if (!historyBusy) void configure(historyTargets);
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
        if (full) {
          const devices = await api.getDevices();
          if (!active()) return;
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
      await Promise.all([refreshDevices(), full && refreshScenes()]);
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
      const { list, statusIds } = current.current;
      const first = lastAttempt.current === 0;
      if (!first) {
        if (!intervalMin || (list && !statusIds.length)) return;
        const elapsed = Date.now() - lastAttempt.current;
        const remaining = intervalMin * 60_000 - elapsed;
        if (elapsed >= 0 && remaining > 0) {
          timer = setTimeout(tick, remaining);
          return;
        }
      }
      // 期限が来たときだけネイティブ側に問い合わせる。復帰時は期限切れならすぐに更新。
      if (!(await visible()) || disposed || document.hidden) return;
      await refresh(first || !list);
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
    store, statuses, list, scenes, allDevices, loading, lastUpdated, listError, sceneError, loadAll,
    statusIds, historyDeviceCount: recording?.count ?? 0,
    historyBg: recording?.background, historyBusy,
    historyError: saveError ?? historyError, changeHistoryBg, retryHistory, stop,
  };
}
