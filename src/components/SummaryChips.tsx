import type { Status } from "../api";
import { fmtNum, hasStatus, isLowBattery, plugWatts, summarize, viewKey, type Category, type DeviceItem, type StatusEntry, type Summary } from "../devices";
import { useI18n, type TFn } from "../i18n";
import { Icon, type IconName } from "./Icon";

const categories = [
  ["climate", "thermo"],
  ["light", "bulb"],
  ["switch", "plug"],
  ["lock", "lock"],
  ["curtain", "curtain"],
  ["sensor", "sensor"],
] as const satisfies readonly (readonly [Category, IconName])[];

interface Reading {
  d: DeviceItem;
  s: Status;
  summary: Summary;
}

function valueFor(cat: Category, items: Reading[], t: TFn): string {
  const on = items.filter(({ summary }) => summary.on);
  switch (cat) {
    case "climate": {
      const temps = items.map(({ s }) => s.temperature).filter(Number.isFinite);
      if (!temps.length) return "—";
      const min = Math.min(...temps);
      const max = Math.max(...temps);
      if (items.length === 1 && typeof items[0].s.humidity === "number") {
        return `${fmtNum(min)}℃ · ${fmtNum(items[0].s.humidity, 0)}%`;
      }
      return min === max ? `${fmtNum(min)}℃` : `${fmtNum(min)}–${fmtNum(max)}℃`;
    }
    case "light":
    case "switch": {
      if (!on.length) return t("chip.allOff");
      const watts = on.reduce((n, { d, s }) => n + (d.kind === "plug" ? plugWatts(s) ?? 0 : 0), 0);
      return t("chip.nOn", { n: on.length }) + (watts ? ` · ${fmtNum(watts, 0)} W` : "");
    }
    case "lock": {
      if (items.some(({ s }) => s.lockState === "jammed")) return t("st.jammed");
      if (items.some(({ s }) => s.doorState === "opened" || s.doorState === "open")) return t("st.doorOpen");
      if (items.some(({ s }) => !["locked", "unlocked"].includes(s.lockState))) return "—";
      return on.length === items.length ? t("chip.allLocked") : t("chip.nUnlocked", { n: items.length - on.length });
    }
    case "curtain":
      if (items.some(({ s }) => typeof s.slidePosition !== "number")) return "—";
      return on.length ? t("chip.nOpen", { n: on.length }) : t("chip.allClosed");
    case "sensor": {
      const n = items.filter(({ summary }) => summary.warn).length;
      return n ? t("chip.nAlerts", { n }) : t("chip.noAlerts");
    }
    default:
      return "—";
  }
}

/** 読み込み中も並びを固定し、取得失敗時は前回値から「すべて施錠」等を推定しない。 */
export function SummaryChips({
  devices,
  statuses,
  onSelect,
}: {
  devices: DeviceItem[];
  statuses: Record<string, StatusEntry>;
  onSelect: (cat: Category) => void;
}) {
  const { t } = useI18n();
  const chips = categories.flatMap(([cat, icon]) => {
    const targets = devices.filter((d) => {
      if (d.category !== cat || !hasStatus(d)) return false;
      const entry = statuses[d.deviceId];
      return d.kind !== "bot" || !entry?.data || entry.error != null || entry.data.deviceMode === "switchMode";
    });
    if (!targets.length) return [];
    const failed = targets.some((d) => statuses[d.deviceId]?.error != null);
    const readings: Reading[] = [];
    for (const d of targets) {
      const entry = statuses[d.deviceId];
      if (entry?.data && !entry.confirming && entry.error == null) readings.push({ d, s: entry.data, summary: summarize(d, entry.data, t) });
    }
    const low = readings.filter(({ s }) => isLowBattery(s));
    const battery = low.length ? Math.min(...low.map(({ s }) => s.battery)) : null;
    const mismatch = targets.some((d) => statuses[d.deviceId]?.lockMismatch);
    const warn = failed || mismatch || readings.some(({ summary }) => summary.warn);
    const label = t(cat === "switch" ? "chip.switch" : viewKey(cat));
    const value = failed ? t("home.unavailable") : readings.length < targets.length ? "…"
      : mismatch ? t("st.lockMismatch")
      : cat === "sensor" && !warn && low.length ? t("attention.count", { n: low.length })
      : valueFor(cat, readings, t);
    return [{ cat, icon, label, value, warn, battery }];
  });

  if (!chips.length) return null;
  return (
    <div className="chips">
      {chips.map((c) => (
        <button
          key={c.cat}
          className={`chip cat-${c.cat}${c.warn ? " warn" : ""}`}
          title={`${c.label} · ${c.value}`}
          onClick={() => onSelect(c.cat)}
        >
          <span className="chip-label">
            <Icon name={c.icon} size={16} />{c.label}
            {c.battery != null && (
              <span className="battery low" title={t("dev.battery")}>
                <Icon name="battery" size={13} />{c.battery}%
              </span>
            )}
          </span>
          <span className="chip-value">{c.value}</span>
        </button>
      ))}
    </div>
  );
}
