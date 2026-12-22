import { useEffect, useMemo, useState, type KeyboardEvent, type PointerEvent } from "react";
import { api } from "../api";
import { fmtNum, type DeviceItem } from "../devices";
import {
  bucketsOf,
  DAY,
  HISTORY_RANGES,
  METRICS,
  nearestIndex,
  segmentsOf,
  statsOf,
  xTicks,
  yTicks,
  type HistoryRange,
  type Metric,
  type Sample,
} from "../history";
import { useI18n } from "../i18n";
import { Segmented, Spinner } from "./Controls";

interface Props {
  device: DeviceItem;
  /** ウィンドウを隠している間も記録しているか */
  background: boolean;
  /** 変わったら読み直す（最新のステータス） */
  reloadKey: unknown;
  onClose: () => void;
}

interface Loaded {
  range: HistoryRange;
  now: number;
  samples: Sample[];
}

/** 温湿度の履歴（グラフと表） */
export function HistorySheet({ device, background, reloadKey, onClose }: Props) {
  const { t, err } = useI18n();
  const [range, setRange] = useState<HistoryRange>(1);
  const [table, setTable] = useState(false);
  const [data, setData] = useState<Loaded | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [hover, setHover] = useState<number | null>(null);

  useEffect(() => {
    let disposed = false;
    const load = async () => {
      const now = Math.floor(Date.now() / 1000);
      try {
        const samples = await api.getHistory(device.deviceId, now - range * DAY);
        if (disposed) return;
        setHover(null);
        setError(null);
        setData({ range, now, samples });
      } catch (e) {
        if (!disposed) setError(e);
      }
    };
    load();
    const timer = setInterval(load, 60_000);
    return () => {
      disposed = true;
      clearInterval(timer);
    };
  }, [device.deviceId, range, reloadKey]);

  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const metrics = data ? METRICS.filter((m) => data.samples.some((s) => s[m.col] !== null)) : [];

  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet history" role="dialog" aria-label={`${device.deviceName} · ${t("hist.title")}`} onClick={(e) => e.stopPropagation()}>
        <h2>{device.deviceName}</h2>
        <div className="history-bar">
          <Segmented
            options={HISTORY_RANGES.map((v) => ({ value: v, label: v === 1 ? t("hist.hours24") : t("hist.days", { n: v }) }))}
            value={range}
            onChange={setRange}
          />
          <Segmented
            options={[{ value: 0, label: t("hist.chart") }, { value: 1, label: t("hist.table") }]}
            value={table ? 1 : 0}
            onChange={(v) => setTable(v === 1)}
          />
        </div>

        {error != null ? (
          <p className="history-empty err-text">{err(error)}</p>
        ) : !data ? (
          <p className="history-empty"><Spinner /></p>
        ) : !metrics.length ? (
          <p className="history-empty">{t("hist.empty")}</p>
        ) : (
          // 期間を切り替えたときは、読み込むまで前の表示を薄く残す
          <div className={data.range === range ? undefined : "history-stale"}>
            {table ? (
              <HistoryTable data={data} metrics={metrics} />
            ) : (
              metrics.map((m) => <Chart key={m.id} metric={m} data={data} hover={hover} onHover={setHover} />)
            )}
          </div>
        )}

        <div className="sheet-footer">
          <span className="muted">
            {t("hist.note")}
            {!background && ` ${t("hist.backgroundOff", { name: t("set.history") })}`}
          </span>
          <button className="primary-btn compact" onClick={onClose}>{t("set.done")}</button>
        </div>
      </div>
    </div>
  );
}

function HistoryTable({ data, metrics }: { data: Loaded; metrics: Metric[] }) {
  const { t, lang } = useI18n();
  const fmt = new Intl.DateTimeFormat(
    lang,
    data.range === 1 ? { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" } : { month: "numeric", day: "numeric", weekday: "short" },
  );
  return (
    <div className="group history-table">
      <table>
        <thead>
          <tr>
            <th scope="col">{t("hist.time")}</th>
            {metrics.map((m) => (
              <th key={m.id} scope="col">
                {t(m.label)} ({m.unit.trim()})
                <small>{t("hist.min")} / {t("hist.avg")} / {t("hist.max")}</small>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {bucketsOf(data.samples, data.range).map((b) => (
            <tr key={b.at}>
              <th scope="row">{fmt.format(b.at * 1000)}</th>
              {metrics.map((m) => {
                const s = statsOf(b.samples, m.col);
                return <td key={m.id}>{s ? [s.min, s.avg, s.max].map((v) => fmtNum(v, m.digits)).join(" / ") : "—"}</td>;
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// グラフの寸法（viewBox の座標）
const W = 620;
const H = 150;
const PLOT = { left: 40, right: 610, top: 8, bottom: 126 };

function Chart({ metric, data, hover, onHover }: {
  metric: Metric;
  data: Loaded;
  /** 注目している記録の番号（すべてのグラフで共通） */
  hover: number | null;
  onHover: (i: number | null) => void;
}) {
  const { t, lang } = useI18n();
  const { samples, now, range } = data;
  const { col, unit, digits } = metric;
  const from = now - range * DAY;

  const plot = useMemo(() => {
    const stats = statsOf(samples, col)!;
    const ys = yTicks(stats, metric.minSpan);
    const [lo, hi] = [ys[0], ys[ys.length - 1]];
    const x = (at: number) => PLOT.left + ((at - from) / (now - from)) * (PLOT.right - PLOT.left);
    const y = (v: number) => PLOT.bottom - ((v - lo) / (hi - lo)) * (PLOT.bottom - PLOT.top);
    const path = segmentsOf(samples, col)
      // 1点だけの線も、丸い端で点として見えるように長さ0の線を引く
      .map((seg) => seg.map(([at, v], i) => `${i ? "L" : "M"}${x(at).toFixed(1)} ${y(v).toFixed(1)}`).join("") + (seg.length === 1 ? "h0" : ""))
      .join("");
    return { stats, ys, xs: xTicks(from, now, range), x, y, path };
  }, [samples, now, from, range, col, metric.minSpan]);

  const { stats, ys, xs, x, y } = plot;
  const value = (v: number) => `${fmtNum(v, digits)}${unit}`;
  const tickFmt = new Intl.DateTimeFormat(lang, range === 1 ? { hour: "2-digit", minute: "2-digit" } : { month: "numeric", day: "numeric" });
  const tipFmt = new Intl.DateTimeFormat(lang, { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
  const summary = `${t("hist.min")} ${value(stats.min)} · ${t("hist.avg")} ${value(stats.avg)} · ${t("hist.max")} ${value(stats.max)}`;

  const point = hover === null ? undefined : samples[hover];
  const v = point?.[col] ?? null;

  const onMove = (e: PointerEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - box.left) / box.width) * W;
    onHover(nearestIndex(samples, col, from + ((px - PLOT.left) / (PLOT.right - PLOT.left)) * (now - from)));
  };
  const onKey = (e: KeyboardEvent) => {
    const step = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0;
    if (!step) return;
    e.preventDefault();
    let i = (hover ?? samples.length) + step;
    while (samples[i] && samples[i][col] === null) i += step;
    if (samples[i]) onHover(i);
  };

  return (
    <section className={`group history-chart metric-${metric.id}`}>
      <header>
        <span className="row-title">{t(metric.label)}</span>
        <span className="row-sub">{summary}</span>
      </header>
      <div className="history-plot">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          role="img"
          aria-label={`${t(metric.label)}: ${v !== null && point ? `${tipFmt.format(point[0] * 1000)} ${value(v)}` : summary}`}
          tabIndex={0}
          onPointerMove={onMove}
          onPointerLeave={() => onHover(null)}
          onBlur={() => onHover(null)}
          onKeyDown={onKey}
        >
          {ys.map((n) => (
            <g key={n}>
              <line className="grid-line" x1={PLOT.left} x2={PLOT.right} y1={y(n)} y2={y(n)} />
              <text x={PLOT.left - 6} y={y(n) + 3.5} textAnchor="end">{fmtNum(n)}</text>
            </g>
          ))}
          {xs.map((at) => (
            <text key={at} x={Math.min(Math.max(x(at), PLOT.left + 12), PLOT.right - 14)} y={H - 6} textAnchor="middle">
              {tickFmt.format(at * 1000)}
            </text>
          ))}
          <path className="series" d={plot.path} />
          {point && v !== null && (
            <>
              <line className="crosshair" x1={x(point[0])} x2={x(point[0])} y1={PLOT.top} y2={PLOT.bottom} />
              <circle cx={x(point[0])} cy={y(v)} r={5} />
            </>
          )}
        </svg>
        {point && v !== null && (
          // 端ではみ出さないよう、位置に合わせてずらす割合も変える
          <div className="history-tip" style={{ left: `${(x(point[0]) / W) * 100}%`, transform: `translateX(-${(x(point[0]) / W) * 100}%)` }}>
            <strong>{value(v)}</strong> {tipFmt.format(point[0] * 1000)}
          </div>
        )}
      </div>
    </section>
  );
}
