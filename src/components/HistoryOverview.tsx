import { useMemo, useState, type KeyboardEvent, type ReactNode } from "react";
import {
  comparisonMetrics, comparisonRows, MAX_SERIES, readingNear, selectedSeries, stepTime, toggleSeries,
  type ComparisonRow, type SeriesSlots,
} from "../comparison";
import { fmtNum, type DeviceItem } from "../devices";
import { historyPath, type HistoryRange, type Metric } from "../history";
import { useI18n } from "../i18n";
import type { Room } from "../rooms";
import { historyRecorded, useHistories } from "../useHistory";
import { Segmented, Spinner } from "./Controls";
import { HistoryAxes, historyScale, HistoryRangePicker, HEIGHT, PLOT, WIDTH } from "./HistoryPlot";
import { Icon } from "./Icon";
import "../history.css";
import "../comparison.css";

interface Props {
  devices: DeviceItem[];
  rooms: Map<string, Room>;
  matches: (...fields: string[]) => boolean;
  noMatch: ReactNode;
  onOpen: (target: { id: string; range: HistoryRange; metric?: Metric["id"] }) => void;
}

const metricKey = (m: Metric) => m.id + m.unit;
const format = (m: Metric, v: number) => fmtNum(v, m.digits) + m.unit;
const dashes = [undefined, "7 3", "2 3", "10 3 2 3"];

export function HistoryOverview({ devices, rooms, matches, noMatch, onOpen }: Props) {
  const { t, err, lang } = useI18n();
  const [range, setRange] = useState<HistoryRange>(1);
  const [chosenMetric, setMetric] = useState("");
  const [selection, setSelection] = useState<SeriesSlots>();
  const readings = useHistories(devices, range);
  const visible = useMemo(() => devices.filter((d) =>
    matches(d.deviceName, d.deviceType, rooms.get(d.deviceId)?.name ?? t("room.unassigned"), t(`view.${d.category}`))),
  [devices, rooms, matches, t]);
  const options = useMemo(() => comparisonMetrics(visible, readings), [visible, readings]);
  const metric = options.find((m) => metricKey(m) === chosenMetric) ?? options[0];
  const time = useMemo(() => new Intl.DateTimeFormat(lang, {
    month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit",
  }), [lang]);
  const { now, rows } = useMemo(() => metric ? comparisonRows(visible, readings, metric, range)
    : { now: 0, rows: [] }, [visible, readings, metric, range]);
  const { series, slots } = useMemo(() => selectedSeries(rows, selection), [rows, selection]);
  if (!devices.length) return <div className="empty"><Icon name="chart" size={26} /><p>{t("compare.noDevices")}</p></div>;
  if (!visible.length) return <>{noMatch}</>;
  const loading = visible.some((d) => {
    const row = readings?.get(d.deviceId);
    return !row?.data && row?.error == null;
  });
  const errors = rows.filter((row) => row.error != null);
  const label = (m: Metric) => t(m.label) + (m.lightMax ? ` 1–${m.lightMax}` : "");

  return (
    <div className="comparison">
      <div className="comparison-bar">
        <Segmented
          label={t("hist.metric")}
          options={options.map((m) => ({ value: metricKey(m), label: label(m) }))}
          value={metricKey(metric)}
          onChange={(key) => { setMetric(key); setSelection(undefined); }}
        />
        <HistoryRangePicker range={range} onChange={setRange} />
      </div>
      {errors.length > 0 && (
        <div className="refresh-warning" role="alert">
          <Icon name="alert" size={16} />
          <span>{errors[0].device.deviceName} · {err(errors[0].error)}</span>
          <button className="pill" onClick={() => errors.forEach(({ device }) => historyRecorded(device.deviceId))}>
            {t("home.retryFailed", { n: errors.length })}
          </button>
        </div>
      )}
      <section className="comparison-card" aria-busy={loading}>
        {series.length ? (
          <ComparisonPlot key={metricKey(metric) + range} series={series} metric={metric} range={range} now={now} />
        ) : (
          <div className="comparison-empty">
            {loading ? <Spinner /> : <><Icon name="chart" size={28} />{t("compare.empty")}</>}
          </div>
        )}
      </section>
      <div className="comparison-heading">
        <h3>{t("home.devices")}</h3>
        <span className="muted">{t("compare.limit", { n: MAX_SERIES })}</span>
        {selection && <button className="pill" onClick={() => setSelection(undefined)}>{t("set.reset")}</button>}
      </div>
      <div className="comparison-card">
        <table className="comparison-table">
          <thead>
            <tr>
              <th scope="col">{t("compare.series")}</th>
              <th scope="col">{t("compare.last")}</th>
              <th scope="col">{t("hist.min")}</th>
              <th scope="col">{t("hist.avg")}</th>
              <th scope="col">{t("hist.max")}</th>
              <th scope="col"><span className="sr-only">{t("hist.open")}</span></th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ device, stats, latest, error }) => {
              const { deviceId: id, deviceName: name, deviceType } = device;
              const index = slots.indexOf(id);
              const room = rooms.get(id)?.name;
              const subtitle = room && room !== name ? `${room} · ${deviceType}` : deviceType;
              const checked = index !== -1;
              const disabled = !stats || (checked ? series.length === 1 : series.length >= MAX_SERIES);
              const open = () => onOpen({ id, range, metric: stats ? metric.id : undefined });
              return (
                <tr key={id} className={checked ? `trace-${index}` : undefined}>
                  <th scope="row">
                    <button className="compare-source" role="checkbox" aria-checked={checked} disabled={disabled}
                      onClick={() => setSelection(toggleSeries(slots, id))} title={`${name} · ${subtitle}`}>
                      <span className="compare-check">{checked && <Icon name="check" size={14} />}</span>
                      <span><strong>{name}</strong><small>{subtitle}</small></span>
                    </button>
                  </th>
                  <td>
                    {stats ? <><strong>{format(metric, latest[metric.col]!)}</strong><small>{time.format(latest[0] * 1000)}</small></>
                      : error != null ? t("home.unavailable") : "—"}
                  </td>
                  <td>{stats ? fmtNum(stats.min, metric.digits) : "—"}</td>
                  <td>{stats ? fmtNum(stats.avg, metric.digits) : "—"}</td>
                  <td>{stats ? fmtNum(stats.max, metric.digits) : "—"}</td>
                  <td>
                    <button className="toolbar-btn" title={t("hist.open")} aria-label={`${name} · ${t("hist.open")}`} onClick={open}>
                      <Icon name="chart" size={17} />
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="muted">{t("hist.note")}</p>
    </div>
  );
}

function ComparisonPlot({ series, now, range, metric }: {
  series: (ComparisonRow & { trace: number })[]; now: number; range: HistoryRange; metric: Metric;
}) {
  const { t, lang } = useI18n();
  const [hover, setHover] = useState<number | null>(null);
  const { scale, paths } = useMemo(() => {
    const scale = historyScale(range, now, metric, {
      min: Math.min(...series.map((s) => s.stats!.min)),
      max: Math.max(...series.map((s) => s.stats!.max)),
    });
    const paths = series.map((s) => historyPath(s.samples, metric.col, scale.x, scale.y, PLOT.bottom).line);
    return { scale, paths };
  }, [range, now, metric, series]);
  const time = useMemo(() => new Intl.DateTimeFormat(lang, {
    month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit",
  }), [lang]);
  const points = series.map(({ samples, latest }) => hover == null ? latest : readingNear(samples, metric.col, hover));
  const values = points.map((p) => p ? format(metric, p[metric.col]!) : "—");
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape") return setHover(null);
    if (!["Home", "End", "ArrowLeft", "ArrowRight"].includes(e.key)) return;
    e.preventDefault();
    setHover(stepTime(series, hover, e.key));
  };
  const { x, y } = scale;
  return (
    <div className="comparison-chart">
      <div className="compare-legend" aria-live="polite" aria-atomic="true">
        {series.map(({ device, trace }, i) => (
          <div key={device.deviceId} className={`trace-${trace}`}>
            <span title={device.deviceName}>
              <svg width="22" height="6" aria-hidden="true">
                <path d="M1 3H21" stroke="var(--series)" strokeDasharray={dashes[trace]} strokeWidth={2.5} strokeLinecap="round" />
              </svg>
              <span>{device.deviceName}</span>
            </span>
            <strong>{values[i]}</strong>
            <small>{points[i] ? time.format(points[i]![0] * 1000) : "—"}</small>
          </div>
        ))}
      </div>
      <div className="history-plot">
        <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} tabIndex={0} role="img"
          aria-label={`${t(metric.label)} · ${t("compare.keys")}`}
          onPointerMove={(e) => setHover(scale.timeAt(e))}
          onPointerLeave={() => setHover(null)} onBlur={() => setHover(null)} onKeyDown={onKey}>
          <HistoryAxes scale={scale} />
          {hover != null && (
            <line className="crosshair" x1={x(hover)} x2={x(hover)} y1={PLOT.top} y2={PLOT.bottom} />
          )}
          {series.map(({ device, trace }, i) => {
            const p = points[i];
            return (
              <g key={device.deviceId} className={`trace-${trace}`}>
                <path className="series" d={paths[i]} strokeDasharray={dashes[trace]} vectorEffect="non-scaling-stroke" />
                {p && <circle cx={x(p[0])} cy={y(p[metric.col]!)} r={hover == null ? 3 : 4.5} />}
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
}
