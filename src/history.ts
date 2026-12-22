// 温湿度の履歴の集計（グラフと表で共通）
import type { DeviceItem } from "./devices";
import { statusQueue } from "./home";
import type { MessageKey } from "./i18n";
import type { Prefs } from "./prefs";

/** 1件の記録：[時刻（秒）, 温度, 湿度, CO2]。機種が返さない項目は null */
export type Sample = [at: number, temperature: number | null, humidity: number | null, co2: number | null];

export const HISTORY_RANGES = [1, 7, 30] as const;
export type HistoryRange = (typeof HISTORY_RANGES)[number];

export const DAY = 24 * 60 * 60;
/** 間がこれより空いたら線をつながない（自動更新が最長の30分でも途切れない長さ） */
const GAP = 45 * 60;

export interface Metric {
  id: "temperature" | "humidity" | "co2";
  /** Sample の何番目か */
  col: 1 | 2 | 3;
  label: MessageKey;
  unit: string;
  digits: number;
  /** 変化が小さいときに揺れを大げさに見せないための、縦軸の最小幅 */
  minSpan: number;
}

export const METRICS: Metric[] = [
  { id: "temperature", col: 1, label: "hist.temperature", unit: "℃", digits: 1, minSpan: 2 },
  { id: "humidity", col: 2, label: "hist.humidity", unit: "%", digits: 0, minSpan: 10 },
  { id: "co2", col: 3, label: "hist.co2", unit: " ppm", digits: 0, minSpan: 200 },
];

export const isHistoryDevice = (d: DeviceItem) => d.kind === "meter" || d.kind === "thermostat";

/** 記録するデバイス（非表示・クラウド無効のものは除く） */
export function historyIds(devices: DeviceItem[], prefs: Prefs): string[] {
  return statusQueue(devices.filter(isHistoryDevice), prefs);
}

export interface Stats {
  min: number;
  max: number;
  avg: number;
}

export function statsOf(samples: Sample[], col: Metric["col"]): Stats | null {
  let min = Infinity;
  let max = -Infinity;
  let sum = 0;
  let n = 0;
  for (const s of samples) {
    const v = s[col];
    if (v === null) continue;
    min = Math.min(min, v);
    max = Math.max(max, v);
    sum += v;
    n++;
  }
  return n ? { min, max, avg: sum / n } : null;
}

/** 記録が途切れたところで分けた線 */
export function segmentsOf(samples: Sample[], col: Metric["col"]): [number, number][][] {
  const out: [number, number][][] = [];
  let prev = -Infinity;
  for (const s of samples) {
    const v = s[col];
    if (v === null) continue;
    if (s[0] - prev > GAP) out.push([]);
    out[out.length - 1].push([s[0], v]);
    prev = s[0];
  }
  return out;
}

const STEPS = [0.5, 1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000];

/** 区切りのよい縦軸の目盛り（両端を含む） */
export function yTicks({ min, max }: Stats, minSpan: number): number[] {
  const pad = Math.max(0, minSpan - (max - min)) / 2;
  const [lo, hi] = [min - pad, max + pad];
  const step = STEPS.find((s) => (hi - lo) / s <= 4) ?? 10_000;
  const from = Math.floor(lo / step);
  const to = Math.ceil(hi / step);
  return Array.from({ length: to - from + 1 }, (_, i) => (from + i) * step);
}

/** 横軸の目盛り。24時間は6時間ごと、7日は毎日、30日は5日ごと（どれも現地時刻の区切り） */
export function xTicks(from: number, to: number, range: HistoryRange): number[] {
  const d = new Date(to * 1000);
  if (range === 1) d.setHours(Math.floor(d.getHours() / 6) * 6, 0, 0, 0);
  else d.setHours(0, 0, 0, 0);
  const out: number[] = [];
  while (d.getTime() / 1000 >= from) {
    out.unshift(d.getTime() / 1000);
    if (range === 1) d.setHours(d.getHours() - 6);
    else d.setDate(d.getDate() - (range === 7 ? 1 : 5));
  }
  return out;
}

/** 表の1行分。24時間は1時間ごと、それ以外は1日ごとにまとめ、新しい順に並べる */
export function bucketsOf(samples: Sample[], range: HistoryRange): { at: number; samples: Sample[] }[] {
  const map = new Map<number, Sample[]>();
  for (const s of samples) {
    const d = new Date(s[0] * 1000);
    if (range === 1) d.setMinutes(0, 0, 0);
    else d.setHours(0, 0, 0, 0);
    const at = d.getTime() / 1000;
    const list = map.get(at);
    if (list) list.push(s);
    else map.set(at, [s]);
  }
  return [...map].map(([at, list]) => ({ at, samples: list })).sort((a, b) => b.at - a.at);
}

/** 横軸の位置にもっとも近い記録の番号（指定の項目に値があるものだけ） */
export function nearestIndex(samples: Sample[], col: Metric["col"], at: number): number | null {
  let best: number | null = null;
  samples.forEach((s, i) => {
    if (s[col] !== null && (best === null || Math.abs(s[0] - at) < Math.abs(samples[best][0] - at))) best = i;
  });
  return best;
}
