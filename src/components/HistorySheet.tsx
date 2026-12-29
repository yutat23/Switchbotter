import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { api } from "../api";
import { fmtNum, type DeviceItem } from "../devices";
import {
  bucketsOf,
  DAY,
  HISTORY_RANGES,
  historyCsv,
  historyPath,
  metricsForDevice,
  nearestIndex,
  statsOf,
  xTicks,
  yTicks,
  type HistoryRange,
  type Metric,
} from "../history";
import { useHistory, type Loaded } from "../useHistory";
import { useI18n } from "../i18n";
import { Segmented, Spinner } from "./Controls";
import { Icon } from "./Icon";
import { Sheet } from "./Sheet";
import "../history.css";

interface Props {
  device: DeviceItem;
  initialMetric?: Metric["id"];
  /** ウィンドウを隠している間も記録しているか */
  background: boolean | undefined;
  onClose: () => void;
}

/** 環境の履歴（グラフと表） */
export function HistorySheet({ device, initialMetric, background, onClose }: Props) {
  const { t, err, lang } = useI18n();
  const [retry, setRetry] = useState(0);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ error?: string } | null>(null);
  const body = useRef<HTMLDivElement>(null);
  const [range, setRange] = useState<HistoryRange>(1);
  const [table, setTable] = useState(false);
  const [selected, setSelected] = useState<Metric["id"] | "all">(initialMetric ?? "all");
  const { data, error } = useHistory(device.deviceId, device.deviceType, range, retry);
  const [hover, setHover] = useState<number | null>(null);
  useEffect(() => setHover(null), [data]);

  useEffect(() => {
    setHover(null);
    setNotice(null);
    body.current?.scrollTo(0, 0);
  }, [range, selected, table]);

  const all = useMemo(() => metricsForDevice(device), [device]);
  const available = useMemo(() => all.filter((m) => data?.samples.some((s) => s[m.col] !== null)), [all, data]);
  const metrics = available.filter((m) => selected === "all" || m.id === selected);
  // 表・件数・最終記録は選択した測定項目にそろえる。CSV には全項目を含める。
  const visible = useMemo(() => {
    const metric = all.find((m) => m.id === selected);
    if (!data || !metric) return data;
    return { ...data, samples: data.samples.filter((s) => s[metric.col] != null) };
  }, [all, data, selected]);

  const save = async () => {
    if (!data?.samples.length || saving || data.range !== range) return;
    setSaving(true);
    setNotice(null);
    try {
      if (await api.saveHistoryCsv(historyCsv(data.samples, device))) setNotice({});
    } catch (e) {
      setNotice({ error: err(e) });
    } finally {
      setSaving(false);
    }
  };
  const fresh = data?.range === range && !error;
  const last = visible?.samples[visible.samples.length - 1];
  const when = last && new Intl.DateTimeFormat(lang, {
    month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit",
  }).format(last[0] * 1000);

  return (
    <Sheet className="history" label={`${device.deviceName} · ${t("hist.title")}`} onClose={onClose}>
      <div className="sheet-title">
        <div className="history-title">
          <h2 title={device.deviceName}>{device.deviceName}</h2>
          <span className="muted">{device.deviceType} · {t("hist.title")}</span>
        </div>
        <div className="btn-row">
          <button className="pill" disabled={!fresh || !data?.samples.length || saving} onClick={save} title={t("hist.exportHint")}>
            {saving ? <Spinner /> : <Icon name="download" size={15} />}
            {t("hist.export")}
          </button>
          <button className="primary-btn compact" onClick={onClose}>{t("set.done")}</button>
        </div>
      </div>
      <div className="history-bar">
        <Segmented
          label={t("hist.range")}
          options={HISTORY_RANGES.map((v) => ({ value: v, label: v === 1 ? t("hist.hours24") : t("hist.days", { n: v }) }))}
          value={range}
          onChange={setRange}
        />
        <div className="btn-row">
          {(available.length > 1 || selected !== "all") && (
            <select
              className="select"
              aria-label={t("hist.metric")}
              value={selected}
              onChange={(e) => setSelected(e.target.value as typeof selected)}
            >
              <option value="all">{t("hist.all")}</option>
              {all.filter((m) => m.id === selected || available.includes(m)).map((m) => (
                <option key={m.id} value={m.id}>{t(m.label)}</option>
              ))}
            </select>
          )}
          <Segmented
            label={t("hist.title")}
            options={[{ value: 0, label: t("hist.chart") }, { value: 1, label: t("hist.table") }]}
            value={table ? 1 : 0}
            onChange={(v) => setTable(v === 1)}
          />
        </div>
      </div>

      <div className="sheet-content" ref={body} aria-busy={!fresh && !error}>
        {error != null ? (
          <div className="history-empty err-text" role="alert">
            <p>{err(error)}</p>
            <button className="pill" onClick={() => setRetry((n) => n + 1)}>{t("upd.retry")}</button>
          </div>
        ) : !visible ? (
          <p className="history-empty"><Spinner /></p>
        ) : !metrics.length ? (
          <p className="history-empty">{t("hist.empty")}</p>
        ) : (
          <div className={fresh ? undefined : "history-stale"}>
            {table ? (
              <HistoryTable data={visible} metrics={metrics} />
            ) : (
              metrics.map((m) => <Chart key={m.id} metric={m} data={visible} hover={hover} onHover={setHover} />)
            )}
          </div>
        )}
      </div>
      <div className="sheet-footer">
        <div className="muted">
          {notice ? (
            <div className={notice.error ? "err-text" : "history-saved"} role="status">
              {notice.error ?? t("hist.saved")}
            </div>
          ) : fresh && when && visible && (
            <div className="history-samples">{t("hist.samples", { n: visible.samples.length.toLocaleString(lang), time: when })}</div>
          )}
          {t("hist.note")}
          {background === false && ` ${t("hist.backgroundOff", { name: t("set.history") })}`}
        </div>
      </div>
    </Sheet>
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
                {t(m.label)}{m.unit && ` (${m.id === "light" ? "1–" + m.unit.slice(1) : m.unit.trim()})`}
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

  const gradient = useId().replace(/:/g, "");
  const plot = useMemo(() => {
    const stats = statsOf(samples, col)!;
    const ys = metric.ticks ?? yTicks(stats, metric.minSpan);
    const [lo, hi] = [ys[0], ys[ys.length - 1]];
    const x = (at: number) => PLOT.left + ((at - from) / (now - from)) * (PLOT.right - PLOT.left);
    const y = (v: number) => PLOT.bottom - ((v - lo) / (hi - lo)) * (PLOT.bottom - PLOT.top);
    const path = historyPath(samples, col, x, y, PLOT.bottom);
    const lastIndex = nearestIndex(samples, col, now)!;
    return { stats, ys, xs: xTicks(from, now, range), x, y, path, latest: samples[lastIndex] };
  }, [samples, now, from, range, col, metric.minSpan, metric.ticks]);

  const { stats, ys, xs, x, y } = plot;
  const value = (v: number) => `${fmtNum(v, digits)}${unit}`;
  const tickFmt = useMemo(() => new Intl.DateTimeFormat(lang,
    range === 1 ? { hour: "2-digit", minute: "2-digit" } : { month: "numeric", day: "numeric" }), [lang, range]);
  const tipFmt = useMemo(() => new Intl.DateTimeFormat(lang,
    { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" }), [lang]);
  const summary = `${t("hist.min")} ${value(stats.min)} · ${t("hist.avg")} ${value(stats.avg)} · ${t("hist.max")} ${value(stats.max)}`;

  const point = hover === null ? undefined : samples[hover];
  const v = point?.[col] ?? null;

  const onMove = (e: PointerEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - box.left) / box.width) * W;
    onHover(nearestIndex(samples, col, from + ((px - PLOT.left) / (PLOT.right - PLOT.left)) * (now - from)));
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Home" || e.key === "End") {
      e.preventDefault();
      onHover(nearestIndex(samples, col, e.key === "Home" ? from : now));
      return;
    }
    const step = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0;
    if (!step) return;
    e.preventDefault();
    let i = (hover ?? (step < 0 ? samples.length : -1)) + step;
    while (samples[i] && samples[i][col] === null) i += step;
    if (samples[i]) onHover(i);
  };

  return (
    <section className={`group history-chart metric-${metric.id}`}>
      <header>
        <span className="row-title">
          <span className="series-dot" />{t(metric.label)}
          <strong title={tipFmt.format(plot.latest[0] * 1000)}>{value(plot.latest[col]!)}</strong>
        </span>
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
          <defs>
            <linearGradient id={gradient} x1="0" x2="0" y1="0" y2="1">
              <stop offset="0%" stopColor="var(--series)" stopOpacity={0.2} />
              <stop offset="100%" stopColor="var(--series)" stopOpacity={0.025} />
            </linearGradient>
          </defs>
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
          <path fill={`url(#${gradient})`} d={plot.path.fill} />
          <path className="series" d={plot.path.line} />
          <circle cx={x(plot.latest[0])} cy={y(plot.latest[col]!)} r={3.5} />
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
