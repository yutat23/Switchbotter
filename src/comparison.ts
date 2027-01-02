import { lightLevelMax, type DeviceItem } from "./devices";
import { DAY, GAP, metricsForDevice, nearestIndex, statsOf, type HistoryRange, type Metric, type Sample } from "./history";
import type { Snapshot } from "./useHistory";

export const MAX_SERIES = 4;

/** 明るさは機種ごとの段階値。分母の異なる機器を同じ目盛りで比較しない。 */
export function comparisonMetrics(devices: DeviceItem[], rows?: Map<string, Snapshot>) {
  const choices = new Map<string, Metric>();
  for (const device of devices) {
    const samples = rows?.get(device.deviceId)?.data?.samples;
    for (const m of metricsForDevice(device)) {
      const key = m.id + m.unit;
      if (choices.has(key)) continue;
      const supported = m.id === "temperature" ? device.kind !== "sensor"
        : m.id === "humidity" ? device.kind === "meter"
        : m.id === "co2" ? /co2/i.test(device.deviceType)
        : !!m.lightMax;
      if (supported || samples?.some((s) => s[m.col] != null)) choices.set(key, m);
    }
  }
  return [...choices.values()].sort((a, b) => a.col - b.col || (a.lightMax ?? 0) - (b.lightMax ?? 0));
}

/** 取得時刻のずれがあっても全機器の集計とグラフを同一期間にそろえる。 */
export function comparisonRows(
  devices: DeviceItem[], readings: Map<string, Snapshot> | undefined, metric: Metric, range: HistoryRange,
) {
  const now = devices.reduce((at, d) => {
    const data = readings?.get(d.deviceId)?.data;
    return data?.range === range ? Math.max(at, data.now) : at;
  }, 0);
  const from = now - DAY * range;
  const rows = devices.map((device) => {
    const reading = readings?.get(device.deviceId);
    const error = reading?.error;
    const matches = metric.id !== "light" || lightLevelMax(device.deviceType) === metric.lightMax;
    const samples = matches && reading?.data?.range === range
      ? reading.data.samples.filter((s) => s[0] >= from && s[0] <= now && s[metric.col] != null)
      : [];
    return { device, error, samples, stats: statsOf(samples, metric.col), latest: samples[samples.length - 1] };
  });
  return { now, rows };
}

export type ComparisonRow = ReturnType<typeof comparisonRows>["rows"][number];
export type SeriesSlots = (string | null)[];

/** 途中の機器を外しても、ほかの機器の色と線種を変えない。追加時は空いた位置を使う。 */
export function selectedSeries(rows: ComparisonRow[], selection?: SeriesSlots) {
  const choices = new Map(rows.filter((row) => row.stats).map((row) => [row.device.deviceId, row]));
  const chosen = selection?.map((id) => id && choices.has(id) ? id : null);
  const slots = chosen?.some(Boolean) ? chosen : [...choices.keys()].slice(0, MAX_SERIES);
  const series = slots.flatMap((id, trace) => id ? [{ ...choices.get(id)!, trace }] : []);
  return { slots, series };
}

export function toggleSeries(slots: SeriesSlots, id: string): SeriesSlots {
  const index = slots.indexOf(id);
  if (index >= 0) return slots.map((v) => v === id ? null : v);
  const vacant = slots.indexOf(null);
  if (vacant >= 0) return slots.map((v, i) => i === vacant ? id : v);
  return slots.length < MAX_SERIES ? [...slots, id] : slots;
}

/** 長い欠測区間にカーソルを合わせたら別の時間帯の値を表示しない。補間は行わない。 */
export function readingNear(samples: Sample[], col: Metric["col"], at: number) {
  const i = nearestIndex(samples, col, at);
  if (i != null && Math.abs(samples[i][0] - at) <= GAP / 2) return samples[i];
}

/** 各系列の次の時刻だけを二分探索する。同時刻はキーボードで1回だけ通る。 */
export function stepTime(series: ComparisonRow[], hover: number | null, key: string) {
  const forward = key === "Home" || key === "ArrowRight";
  const anchor = hover == null || key === "Home" || key === "End" ? (forward ? -Infinity : Infinity) : hover;
  let next = forward ? Infinity : -Infinity;
  for (const { samples } of series) {
    let lo = 0, hi = samples.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (forward ? samples[mid][0] <= anchor : samples[mid][0] < anchor) lo = mid + 1;
      else hi = mid;
    }
    if (forward && lo < samples.length) next = Math.min(next, samples[lo][0]);
    if (!forward && lo > 0) next = Math.max(next, samples[lo - 1][0]);
  }
  return Number.isFinite(next) ? next : hover;
}
