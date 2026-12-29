import { useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { api, inTauri } from "./api";
import { DAY, historySamples, type HistoryRange, type Sample } from "./history";

export interface Loaded {
  range: HistoryRange;
  now: number;
  samples: Sample[];
}

interface Snapshot {
  data: Loaded | null;
  error: unknown;
}
type Subscriber = (value: Snapshot) => void;
const empty: Snapshot = { data: null, error: null };

// 同じ機器・期間なら温度・湿度・CO₂のグラフと履歴画面で結果とタイマーを共有する。
const periods = new Map<string, ReturnType<typeof createPeriod>>();
let unlisten: Promise<() => void> | undefined;

export function historyRecorded(id: string) {
  for (const period of periods.values()) if (period.id === id) void period.load();
}

function refreshVisible() {
  for (const period of periods.values()) void period.load();
}

function clearReadings() {
  for (const period of periods.values()) period.clear();
}

function createPeriod(id: string, deviceType: string, range: HistoryRange) {
  const subscribers = new Set<Subscriber>();
  let value = empty;
  let version = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  function publish(next: Snapshot) {
    value = next;
    for (const receive of subscribers) receive(next);
  }
  function cancel() {
    clearTimeout(timer);
    version++;
  }
  function schedule() {
    if (!document.hidden) timer = setTimeout(load, 10 * 60_000);
  }
  function clear() {
    cancel();
    publish({ data: { range, now: Math.floor(Date.now() / 1000), samples: [] }, error: null });
    schedule();
  }
  async function load() {
    cancel();
    if (document.hidden) return;
    const request = version;
    const now = Math.floor(Date.now() / 1000);
    const from = now - range * DAY;
    try {
      const rows = await api.getHistory(id, from);
      if (request !== version) return;
      const samples = historySamples(rows, { deviceType }, from, now);
      publish({ data: { range, now, samples }, error: null });
    } catch (error) {
      if (request === version) publish({ data: null, error });
    } finally {
      if (request === version) schedule();
    }
  }
  return { id, subscribers, current: () => value, load, clear, cancel };
}

/** 最後のグラフを閉じたら履歴・タイマー・通知を解放する。 */
export function subscribeHistory(id: string, deviceType: string, range: HistoryRange, receive: Subscriber) {
  if (!periods.size) {
    document.addEventListener("visibilitychange", refreshVisible);
    window.addEventListener("history-cleared", clearReadings);
    if (inTauri) {
      unlisten = listen<string>("history-recorded", (e) => historyRecorded(e.payload)).catch(() => () => {});
    }
  }
  const key = `${id}:${range}:${deviceType}`;
  const period = periods.get(key) ?? createPeriod(id, deviceType, range);
  periods.set(key, period);
  period.subscribers.add(receive);
  receive(period.current());
  if (period.subscribers.size === 1 || period.current().error != null) void period.load();
  return () => {
    if (!period.subscribers.delete(receive) || period.subscribers.size) return;
    period.cancel();
    periods.delete(key);
    if (!periods.size) {
      document.removeEventListener("visibilitychange", refreshVisible);
      window.removeEventListener("history-cleared", clearReadings);
      void unlisten?.then((off) => off());
      unlisten = undefined;
    }
  };
}

export function useHistory(id: string, deviceType: string, range: HistoryRange, retry = 0) {
  const [state, setState] = useState(empty);
  useEffect(() => subscribeHistory(id, deviceType, range, setState), [id, deviceType, range, retry]);
  return state;
}
