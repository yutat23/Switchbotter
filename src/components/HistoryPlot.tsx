import { useMemo, type PointerEvent } from "react";
import { fmtNum } from "../devices";
import { DAY, HISTORY_RANGES, xTicks, yTicks, type HistoryRange, type Metric } from "../history";
import { useI18n } from "../i18n";
import { Segmented } from "./Controls";

export function HistoryRangePicker({ range, onChange }: { range: HistoryRange; onChange: (v: HistoryRange) => void }) {
  const { t } = useI18n();
  return (
    <Segmented
      label={t("hist.range")}
      options={HISTORY_RANGES.map((v) => ({ value: v, label: v === 1 ? t("hist.hours24") : t("hist.days", { n: v }) }))}
      value={range}
      onChange={onChange}
    />
  );
}

// 個別の履歴と複数台の比較で、目盛り・描画範囲・ポインターからの時刻変換をそろえる。
export const WIDTH = 620;
export const HEIGHT = 150;
export const PLOT = { left: 40, right: 610, top: 8, bottom: 126 };

export function historyScale(range: HistoryRange, now: number, metric: Metric, bounds: { min: number; max: number }) {
  const from = now - range * DAY;
  const ys = metric.ticks ?? yTicks(bounds, metric.minSpan);
  const [lo, hi] = [ys[0], ys[ys.length - 1]];
  const x = (at: number) => PLOT.left + ((at - from) / (now - from)) * (PLOT.right - PLOT.left);
  const y = (v: number) => PLOT.bottom - ((v - lo) / (hi - lo)) * (PLOT.bottom - PLOT.top);
  const timeAt = (e: PointerEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - box.left) / box.width) * WIDTH;
    const ratio = Math.max(0, Math.min(1, (px - PLOT.left) / (PLOT.right - PLOT.left)));
    return from + ratio * (now - from);
  };
  return { range, from, x, y, timeAt, ys, xs: xTicks(from, now, range) };
}

export function HistoryAxes({ scale }: { scale: ReturnType<typeof historyScale> }) {
  const { lang } = useI18n();
  const { range, ys, xs, x, y } = scale;
  const fmt = useMemo(() => new Intl.DateTimeFormat(lang,
    range === 1 ? { hour: "2-digit", minute: "2-digit" } : { month: "numeric", day: "numeric" }), [lang, range]);
  return (
    <g aria-hidden="true">
      {ys.map((n) => (
        <g key={n}>
          <line className="grid-line" x1={PLOT.left} x2={PLOT.right} y1={y(n)} y2={y(n)} />
          <text x={PLOT.left - 6} y={y(n) + 3.5} textAnchor="end">{fmtNum(n)}</text>
        </g>
      ))}
      {xs.map((at) => (
        <text key={at} x={Math.min(Math.max(x(at), PLOT.left + 12), PLOT.right - 20)} y={HEIGHT - 6} textAnchor="middle">
          {fmt.format(at * 1000)}
        </text>
      ))}
    </g>
  );
}
