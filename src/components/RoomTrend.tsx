import { memo } from "react";
import { fmtNum, type DeviceItem } from "../devices";
import { DAY, historyPath, statsOf, type Metric } from "../history";
import { useI18n } from "../i18n";
import { useHistory } from "../useHistory";

/** 履歴のある数値だけを小さく表示する。欠測・失敗を直線やゼロ値で埋めない。 */
export const RoomTrend = memo(function RoomTrend({ device, metric }: { device: DeviceItem; metric: Metric }) {
  const { t } = useI18n();
  const { data, error } = useHistory(device.deviceId, device.deviceType, 1);
  if (!data || error) return null;
  const stats = statsOf(data.samples, metric.col);
  if (!stats) return null;
  const span = Math.max(metric.minSpan, stats.max - stats.min);
  const center = (stats.min + stats.max) / 2;
  const { line, fill } = historyPath(data.samples, metric.col,
    (time) => 1 + ((time - data.now + DAY) / DAY) * 62,
    (v) => 12 - (v - center) / span * 19, 24);
  if (!fill) return null;
  const label = (v: number) => fmtNum(v, metric.digits) + metric.unit;
  return (
    <svg className="room-trend" viewBox="0 0 64 24" preserveAspectRatio="none" aria-hidden="true">
      <title>{t("hist.hours24")} · {t("hist.min")} {label(stats.min)} · {t("hist.max")} {label(stats.max)}</title>
      <path d={fill} fill="currentColor" opacity="0.1" />
      <path d={line} stroke="currentColor" fill="none" strokeLinecap="round" strokeLinejoin="round"
        strokeWidth="1.4" vectorEffect="non-scaling-stroke" />
    </svg>
  );
});
