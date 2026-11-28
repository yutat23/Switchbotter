import type { Status } from "../api";
import { fmtNum, summarize, type Category, type DeviceItem } from "../devices";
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
  const withStatus = devices
    .map((d) => ({ d, s: statuses[d.deviceId]?.data }))
    .filter((x): x is { d: DeviceItem; s: Status } => !!x.s);
  const of = (k: DeviceItem["kind"] | DeviceItem["kind"][]) =>
    withStatus.filter(({ d }) => (Array.isArray(k) ? k.includes(d.kind) : d.kind === k));

  const chips: Chip[] = [];

  const meters = of("meter").filter(({ s }) => typeof s.temperature === "number");
  if (meters.length) {
    const temps = meters.map(({ s }) => s.temperature as number);
    const min = Math.min(...temps);
    const max = Math.max(...temps);
    chips.push({
      cat: "climate",
      icon: "thermo",
      label: "温湿度",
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
    const on = lights.filter(({ d, s }) => summarize(d, s).on).length;
    chips.push({ cat: "light", icon: "bulb", label: "照明", value: on ? `${on}台オン` : "すべてオフ" });
  }

  const plugs = of(["plug", "bot"]).filter(({ d, s }) => summarize(d, s).toggleable);
  if (plugs.length) {
    const on = plugs.filter(({ d, s }) => summarize(d, s).on);
    const watt = on.reduce((sum, { s }) => sum + (typeof s.weight === "number" ? s.weight : 0), 0);
    chips.push({
      cat: "switch",
      icon: "plug",
      label: "スイッチ",
      value: on.length ? `${on.length}台オン${watt ? ` · ${fmtNum(watt, 0)}W` : ""}` : "すべてオフ",
    });
  }

  const locks = of("lock");
  if (locks.length) {
    const open = locks.filter(({ s }) => s.lockState !== "locked").length;
    chips.push({ cat: "lock", icon: "lock", label: "ロック", value: open ? `${open}台 解錠中` : "すべて施錠", warn: open > 0 });
  }

  const curtains = of("curtain");
  if (curtains.length) {
    const open = curtains.filter(({ d, s }) => summarize(d, s).on).length;
    chips.push({ cat: "curtain", icon: "curtain", label: "カーテン", value: open ? `${open}台 開` : "すべて閉" });
  }

  const sensors = of("sensor");
  if (sensors.length) {
    const alerts = sensors.filter(({ d, s }) => summarize(d, s).warn).length;
    chips.push({ cat: "sensor", icon: "sensor", label: "センサー", value: alerts ? `${alerts}件 検知` : "異常なし", warn: alerts > 0 });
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
