import type { Status } from "../api";
import { fmtNum, summarize, viewKey, type Category, type DeviceItem } from "../devices";
import { useI18n } from "../i18n";
import { Icon, type IconName } from "./Icon";

interface Chip {
  cat: Category;
  icon: IconName;
  label: string;
  value: string;
  warn?: boolean;
}

/** Apple Home 風の状態サマリー（「すべて」画面の上部） */
export function SummaryChips({
  devices,
  statuses,
  onSelect,
}: {
  devices: DeviceItem[];
  statuses: Record<string, { data?: Status } | undefined>;
  onSelect: (cat: Category) => void;
}) {
  const { t } = useI18n();
  const withStatus = devices
    .map((d) => ({ d, s: statuses[d.deviceId]?.data }))
    .filter((x): x is { d: DeviceItem; s: Status } => !!x.s);
  const of = (k: DeviceItem["kind"] | DeviceItem["kind"][]) =>
    withStatus.filter(({ d }) => (Array.isArray(k) ? k.includes(d.kind) : d.kind === k));
  const sum = (d: DeviceItem, s: Status) => summarize(d, s, t);

  const chips: Chip[] = [];

  const meters = of("meter").filter(({ s }) => typeof s.temperature === "number");
  if (meters.length) {
    const temps = meters.map(({ s }) => s.temperature as number);
    const min = Math.min(...temps);
    const max = Math.max(...temps);
    chips.push({
      cat: "climate",
      icon: "thermo",
      label: t(viewKey("climate")),
      value:
        meters.length === 1
          ? `${fmtNum(min)}℃ · ${fmtNum(meters[0].s.humidity, 0)}%`
          : min === max
            ? `${fmtNum(min)}℃`
            : `${fmtNum(min)}〜${fmtNum(max)}℃`,
    });
  }

  const lights = of("light");
  if (lights.length) {
    const on = lights.filter(({ d, s }) => sum(d, s).on).length;
    chips.push({ cat: "light", icon: "bulb", label: t(viewKey("light")), value: on ? t("chip.nOn", { n: on }) : t("chip.allOff") });
  }

  const plugs = of(["plug", "bot"]).filter(({ d, s }) => sum(d, s).toggleable);
  if (plugs.length) {
    const on = plugs.filter(({ d, s }) => sum(d, s).on);
    const watt = on.reduce((acc, { s }) => acc + (typeof s.weight === "number" ? s.weight : 0), 0);
    chips.push({
      cat: "switch",
      icon: "plug",
      label: t("chip.switch"),
      value: on.length ? `${t("chip.nOn", { n: on.length })}${watt ? ` · ${fmtNum(watt, 0)}W` : ""}` : t("chip.allOff"),
    });
  }

  const locks = of("lock");
  if (locks.length) {
    const open = locks.filter(({ s }) => s.lockState !== "locked").length;
    chips.push({
      cat: "lock",
      icon: "lock",
      label: t(viewKey("lock")),
      value: open ? t("chip.nUnlocked", { n: open }) : t("chip.allLocked"),
      warn: open > 0,
    });
  }

  const curtains = of("curtain");
  if (curtains.length) {
    const open = curtains.filter(({ d, s }) => sum(d, s).on).length;
    chips.push({ cat: "curtain", icon: "curtain", label: t(viewKey("curtain")), value: open ? t("chip.nOpen", { n: open }) : t("chip.allClosed") });
  }

  const sensors = of("sensor");
  if (sensors.length) {
    const alerts = sensors.filter(({ d, s }) => sum(d, s).warn).length;
    chips.push({
      cat: "sensor",
      icon: "sensor",
      label: t(viewKey("sensor")),
      value: alerts ? t("chip.nAlerts", { n: alerts }) : t("chip.noAlerts"),
      warn: alerts > 0,
    });
  }

  if (!chips.length) return null;

  return (
    <div className="chips">
      {chips.map((c) => (
        <button key={c.cat} className={`chip cat-${c.cat}${c.warn ? " warn" : ""}`} onClick={() => onSelect(c.cat)}>
          <span className="chip-icon">
            <Icon name={c.icon} size={14} />
          </span>
          <span className="chip-text">
            <span className="chip-label">{c.label}</span>
            <span className="chip-value">{c.value}</span>
          </span>
        </button>
      ))}
    </div>
  );
}
