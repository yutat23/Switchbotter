// 環境の履歴の集計（グラフと表で共通）
import { measurement } from "./api";
import { lightLevelMax, type DeviceItem } from "./devices";
import { statusQueue } from "./home";
import type { MessageKey } from "./i18n";
import type { Prefs } from "./prefs";

/** 旧形式や機種が返さない項目は Rust 側で null に揃える */
export type Sample = [at: number, temperature: number | null, humidity: number | null, co2: number | null, light: number | null];

export const HISTORY_RANGES = [1, 7, 30, 90] as const;
export type HistoryRange = (typeof HISTORY_RANGES)[number];

export const DAY = 24 * 60 * 60;
/** 間がこれより空いたら線をつながない（自動更新が最長の30分でも途切れない長さ） */
export const GAP = 45 * 60;

export interface Metric {
  id: "temperature" | "humidity" | "co2" | "light";
  /** Sample の何番目か */
  col: 1 | 2 | 3 | 4;
  label: MessageKey;
  unit: string;
  digits: number;
  /** 変化が小さいときに揺れを大げさに見せないための、縦軸の最小幅 */
  minSpan: number;
  lightMax?: number;
  ticks?: number[];
}

export const METRICS: Metric[] = [
  { id: "temperature", col: 1, label: "hist.temperature", unit: "℃", digits: 1, minSpan: 2 },
  { id: "humidity", col: 2, label: "hist.humidity", unit: "%", digits: 0, minSpan: 10 },
  { id: "co2", col: 3, label: "hist.co2", unit: " ppm", digits: 0, minSpan: 200 },
  { id: "light", col: 4, label: "hist.light", unit: "", digits: 1, minSpan: 4 },
];

export function metricsForDevice(device: DeviceItem): Metric[] {
  const max = lightLevelMax(device.deviceType);
  return METRICS.map((m) => m.id === "light" && max
    ? { ...m, lightMax: max, unit: `/${max}`, ticks: max === 100 ? [1, 25, 50, 75, 100] : max === 20 ? [1, 5, 10, 15, 20] : [1, 3, 5, 7, 10] }
    : m);
}

export const isHistoryDevice = (d: DeviceItem) =>
  d.kind === "meter" || d.kind === "thermostat" || lightLevelMax(d.deviceType) != null;

/** 記録するデバイス（非表示・クラウド無効のものは除く） */
export function historyIds(devices: DeviceItem[], prefs: Prefs): string[] {
  return statusQueue(devices.filter(isHistoryDevice), prefs);
}

/** 古い4列の行、時計を戻す前の未来の行、機種の範囲外の値を表示と書き出しから除く。 */
export function historySamples(rows: Sample[], device: Pick<DeviceItem, "deviceType">, from: number, to: number): Sample[] {
  const maxLight = lightLevelMax(device.deviceType);
  const out: Sample[] = [];
  for (const [at, t, h, c, level] of rows) {
    if (!Number.isSafeInteger(at) || at < from || at > to) continue;
    const sample: Sample = [
      at, measurement(t, -273.15, 1000), measurement(h, 0, 100), measurement(c, 0, 9999),
      maxLight && Number.isInteger(level) ? measurement(level, 1, maxLight) : null,
    ];
    if (sample.slice(1).some((v) => v != null)) out.push(sample);
  }
  return out;
}

/** 日時は UTC で固定する。機器名などの自由入力はセルに含めない。 */
export function historyCsv(samples: Sample[], device: DeviceItem) {
  const header = "timestamp_utc,temperature_c,humidity_pct,co2_ppm,light_level,light_max";
  const maxLight = lightLevelMax(device.deviceType);
  const rows = samples.map(([at, t, h, c, light]) =>
    [new Date(at * 1000).toISOString(), t, h, c, light, light == null ? null : maxLight].join(","));
  return [header, ...rows, ""].join("\r\n");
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
    if (v == null || !Number.isFinite(v)) continue;
    min = Math.min(min, v);
    max = Math.max(max, v);
    sum += v;
    n++;
  }
  return n ? { min, max, avg: sum / n } : null;
}

/** 欠測を飛ばし、有効な点と新しい線の始まりを元の並び順で渡す。 */
function visitPoints(samples: Sample[], col: Metric["col"], visit: (i: number, starts: boolean) => void) {
  let prev = -Infinity;
  for (let i = 0; i < samples.length; i++) {
    const sample = samples[i];
    if (!Number.isFinite(sample[col])) continue;
    visit(i, sample[0] - prev > GAP);
    prev = sample[0];
  }
}

/** 記録が途切れたところで分けた線 */
export function segmentsOf(samples: Sample[], col: Metric["col"]): [number, number][][] {
  const out: [number, number][][] = [];
  visitPoints(samples, col, (i, starts) => {
    if (starts) out.push([]);
    out[out.length - 1].push([samples[i][0], samples[i][col]!]);
  });
  return out;
}

const STEPS = [0.5, 1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000];

/** 区切りのよい縦軸の目盛り（両端を含む） */
export function yTicks({ min, max }: Pick<Stats, "min" | "max">, minSpan: number): number[] {
  const pad = Math.max(0, minSpan - (max - min)) / 2;
  const [lo, hi] = [min - pad, max + pad];
  const step = STEPS.find((s) => (hi - lo) / s <= 4) ?? 10_000;
  const from = Math.floor(lo / step);
  const to = Math.ceil(hi / step);
  return Array.from({ length: to - from + 1 }, (_, i) => (from + i) * step);
}

/** 横軸の目盛り。現地時刻の区切りにそろえる。 */
export function xTicks(from: number, to: number, range: HistoryRange): number[] {
  const d = new Date(to * 1000);
  if (range === 1) d.setHours(Math.floor(d.getHours() / 6) * 6, 0, 0, 0);
  else d.setHours(0, 0, 0, 0);
  const out: number[] = [];
  while (d.getTime() / 1000 >= from) {
    out.unshift(d.getTime() / 1000);
    if (range === 1) d.setHours(d.getHours() - 6);
    else d.setDate(d.getDate() - (range === 7 ? 1 : range === 30 ? 5 : 15));
  }
  return out;
}

/** 表の1行分。24時間は1時間ごと、それ以外は1日ごとにまとめ、新しい順に並べる */
export function bucketsOf(samples: Sample[], range: HistoryRange): { at: number; samples: Sample[] }[] {
  const map = new Map<number, Sample[]>();
  for (const s of samples) {
    const d = new Date(s[0] * 1000);
    // 夏時間の終了時に同じ時刻が2回現れても、別の1時間として集計する。
    if (range === 1) d.setTime(d.getTime() - (d.getMinutes() * 60 + d.getSeconds()) * 1000);
    else d.setHours(0, 0, 0, 0);
    const at = d.getTime() / 1000;
    const list = map.get(at);
    if (list) list.push(s);
    else map.set(at, [s]);
  }
  return [...map].map(([at, list]) => ({ at, samples: list })).sort((a, b) => b.at - a.at);
}

/** 時刻順に並んだ記録から、ポインターの左右の有効な値を二分探索で探す。 */
export function nearestIndex(samples: Sample[], col: Metric["col"], at: number): number | null {
  let lo = 0;
  let hi = samples.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (samples[mid][0] < at) lo = mid + 1;
    else hi = mid;
  }
  let left = lo - 1;
  let right = lo;
  while (left >= 0 && samples[left][col] == null) left--;
  while (right < samples.length && samples[right][col] == null) right++;
  if (left < 0) return right < samples.length ? right : null;
  if (right === samples.length || at - samples[left][0] <= samples[right][0] - at) return left;
  return right;
}

/** 画面上で重なる記録は各ピクセルの最小・最大を時間順に残す。元の集計値と欠測区間は変えない。 */
export function historyPath(samples: Sample[], col: Metric["col"], x: (at: number) => number, y: (value: number) => number, bottom: number) {
  let line = "";
  let fill = "";
  const coords: string[] = [];
  // 全点を別配列に変換せず、今のピクセルの先頭・末尾・極値の添字だけを持つ。
  let pixel = -Infinity;
  let start = -1, min = -1, max = -1, last = -1;
  let left = 0;
  const append = (i: number) => {
    const s = samples[i];
    coords.push(`${x(s[0]).toFixed(1)} ${y(s[col]!).toFixed(1)}`);
  };
  const flush = (endSegment: boolean) => {
    if (start < 0) return;
    if (!coords.length) left = samples[start][0];
    append(start);
    const early = Math.min(min, max);
    const late = Math.max(min, max);
    if (early > start && early < last) append(early);
    if (late !== early && late > start && late < last) append(late);
    if (last !== start) append(last);
    if (!endSegment) return;
    const path = "M" + coords.join("L");
    line += path + (coords.length === 1 ? "h0" : "");
    if (coords.length > 1) fill += `${path}V${bottom}H${x(left).toFixed(1)}Z`;
    coords.length = 0;
  };

  visitPoints(samples, col, (i, starts) => {
    const next = Math.floor(x(samples[i][0]));
    if (starts || next !== pixel) {
      flush(starts);
      pixel = next;
      start = min = max = i;
    } else {
      const value = samples[i][col]!;
      if (value < samples[min][col]!) min = i;
      if (value > samples[max][col]!) max = i;
    }
    last = i;
  });
  flush(true);
  return { line, fill };
}
