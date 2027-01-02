import { useEffect, useState } from "react";
import { api } from "./api";
import type { DeviceItem } from "./devices";
import { DAY, historySamples, type HistoryRange, type Sample } from "./history";
import { limitConcurrency } from "./queue";

export interface Loaded {
  range: HistoryRange;
  now: number;
  samples: Sample[];
}

export interface Snapshot {
  data: Loaded | null;
  error: unknown;
}
type Subscriber = (value: Snapshot) => void;
const empty: Snapshot = { data: null, error: null };

// 同じ機器・期間なら温度・湿度・CO₂のグラフと履歴画面で結果とタイマーを共有する。
const periods = new Map<string, ReturnType<typeof createPeriod>>();
const read = limitConcurrency(3);

export function historyRecorded(id: string) {
  for (const period of periods.values()) if (period.id === id) void period.load();
}

export function refreshVisibleHistory() {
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
      const rows = await read(async () => request === version ? api.getHistory(id, from) : null);
      if (request !== version || !rows) return;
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
    document.addEventListener("visibilitychange", refreshVisibleHistory);
    window.addEventListener("history-cleared", clearReadings);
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
      document.removeEventListener("visibilitychange", refreshVisibleHistory);
      window.removeEventListener("history-cleared", clearReadings);
    }
  };
}

export function useHistory(id: string, deviceType: string, range: HistoryRange, retry = 0) {
  const [state, setState] = useState(empty);
  useEffect(() => subscribeHistory(id, deviceType, range, setState), [id, deviceType, range, retry]);
  return state;
}

/** 一覧を再取得しても同じ機器は読み直さず、同時に届くグラフをまとめて描画する。 */
export function useHistories(devices: DeviceItem[], range: HistoryRange) {
  const key = JSON.stringify(devices.map((d) => [d.deviceId, d.deviceType]));
  const [state, setState] = useState<{ key: string; range: HistoryRange; rows: Map<string, Snapshot> }>();
  useEffect(() => {
    const targets: [string, string][] = JSON.parse(key);
    const rows = new Map<string, Snapshot>();
    let frame: number | undefined;
    const stops = targets.map(([id, type]) => subscribeHistory(id, type, range, (snapshot) => {
      rows.set(id, snapshot);
      frame ??= requestAnimationFrame(() => {
        frame = undefined;
        setState({ key, range, rows: new Map(rows) });
      });
    }));
    return () => {
      if (frame != null) cancelAnimationFrame(frame);
      stops.forEach((stop) => stop());
    };
  }, [key, range]);
  return state?.key === key && state.range === range ? state.rows : undefined;
}
