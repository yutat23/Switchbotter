import type { Device, IrRemote, Status } from "./api";
import type { IconName } from "./components/Icon";

/** UI 上の振る舞いを決めるデバイス種別 */
export type Kind =
  | "bot"
  | "plug"
  | "light"
  | "curtain"
  | "lock"
  | "meter"
  | "sensor"
  | "humidifier"
  | "fan"
  | "vacuum"
  | "hub"
  | "other";

export type Category =
  | "light"
  | "switch"
  | "curtain"
  | "lock"
  | "climate"
  | "sensor"
  | "appliance"
  | "remote"
  | "hub";

export type View = "all" | "favorite" | "scene" | Category;

export interface DeviceItem extends Device {
  kind: Kind;
  category: Category;
}

export interface RemoteItem extends IrRemote {
  category: "remote";
}

export function kindOf(type: string): Kind {
  const t = type.toLowerCase();
  if (t === "bot") return "bot";
  if (t.includes("lock")) return "lock";
  if (t.includes("plug") || t.includes("relay switch")) return "plug";
  if (t.includes("bulb") || t.includes("light") || t.includes("lamp")) return "light";
  if (t.includes("curtain") || t.includes("shade") || t.includes("blind")) return "curtain";
  if (t.includes("meter") || t === "woiosensor" || t === "hub 2" || t === "hub 3") return "meter";
  if (t.includes("sensor") || t.includes("detector")) return "sensor";
  if (t.includes("humidifier")) return "humidifier";
  if (t.includes("fan")) return "fan";
  if (t.includes("vacuum") || t.includes("robot")) return "vacuum";
  if (t.includes("hub")) return "hub";
  return "other";
}

const CATEGORY_OF: Record<Kind, Category> = {
  bot: "switch",
  plug: "switch",
  light: "light",
  curtain: "curtain",
  lock: "lock",
  meter: "climate",
  sensor: "sensor",
  humidifier: "appliance",
  fan: "appliance",
  vacuum: "appliance",
  hub: "hub",
  other: "hub",
};

export function toDeviceItem(d: Device): DeviceItem {
  const kind = kindOf(d.deviceType);
  return { ...d, kind, category: CATEGORY_OF[kind] };
}

export function toRemoteItem(r: IrRemote): RemoteItem {
  return { ...r, category: "remote" };
}

/** ステータス取得に意味があるか（ハブ単体などは取得しない） */
export function hasStatus(d: DeviceItem) {
  return d.kind !== "hub" && d.enableCloudService !== false;
}

export const KIND_ICON: Record<Kind, IconName> = {
  bot: "bot",
  plug: "plug",
  light: "bulb",
  curtain: "curtain",
  lock: "lock",
  meter: "thermo",
  sensor: "sensor",
  humidifier: "drop",
  fan: "fan",
  vacuum: "vacuum",
  hub: "hub",
  other: "hub",
};

export const VIEWS: { id: View; label: string; icon: IconName }[] = [
  { id: "all", label: "すべて", icon: "grid" },
  { id: "favorite", label: "お気に入り", icon: "star" },
  { id: "scene", label: "シーン", icon: "sparkles" },
  { id: "light", label: "照明", icon: "bulb" },
  { id: "switch", label: "スイッチ・プラグ", icon: "plug" },
  { id: "curtain", label: "カーテン", icon: "curtain" },
  { id: "lock", label: "ロック", icon: "lock" },
  { id: "climate", label: "温湿度", icon: "thermo" },
  { id: "sensor", label: "センサー", icon: "sensor" },
  { id: "appliance", label: "家電", icon: "fan" },
  { id: "remote", label: "赤外線リモコン", icon: "remote" },
  { id: "hub", label: "ハブ・その他", icon: "hub" },
];

export const VIEW_LABEL = Object.fromEntries(VIEWS.map((v) => [v.id, v.label])) as Record<
  View,
  string
>;

// ---------- 状態の要約（タイル・サマリー・クイックパネルで共通） ----------

export const isPowerOn = (s: Status) =>
  s.power === "on" || s.switchStatus === 1 || s.switch1Status === 1;

/** ON/OFF 操作で楽観的に反映する状態 */
export const powerPatch = (s: Status, on: boolean): Status =>
  "switchStatus" in s ? { switchStatus: on ? 1 : 0 } : { power: on ? "on" : "off" };

export const fmtNum = (n: unknown, digits = 1) =>
  typeof n === "number" ? n.toFixed(digits).replace(/\.0$/, "") : "--";

export interface Summary {
  /** タイルを点灯表示にするか */
  on: boolean;
  /** 状態の説明 */
  sub: string;
  /** turnOn / turnOff で操作できるか */
  toggleable: boolean;
  /** 注意を促す状態（解錠中・窓が開いている など） */
  warn?: boolean;
}

export function summarize(d: DeviceItem, s: Status): Summary {
  const onOff = (on: boolean, extra = "") => (on ? "オン" : "オフ") + extra;
  switch (d.kind) {
    case "bot": {
      const on = isPowerOn(s);
      const sw = s.deviceMode === "switchMode";
      return { on, sub: sw ? onOff(on) : "押すモード", toggleable: sw };
    }
    case "plug": {
      const on = isPowerOn(s);
      const watt = typeof s.weight === "number" ? s.weight : typeof s.power === "number" ? s.power : undefined;
      return { on, sub: onOff(on, watt !== undefined ? ` · ${fmtNum(watt)} W` : ""), toggleable: true };
    }
    case "light": {
      const on = isPowerOn(s);
      const b = typeof s.brightness === "number" ? ` · ${s.brightness}%` : "";
      return { on, sub: onOff(on, on ? b : ""), toggleable: true };
    }
    case "humidifier":
    case "fan": {
      const on = isPowerOn(s);
      const h = typeof s.humidity === "number" ? ` · 湿度 ${s.humidity}%` : "";
      return { on, sub: onOff(on, h), toggleable: true };
    }
    case "curtain": {
      if (d.deviceType === "Blind Tilt") {
        const pos = s.slidePosition;
        return {
          on: typeof pos === "number" && pos !== 0 && pos !== 100,
          sub: typeof pos === "number" ? `角度 ${pos}` : "",
          toggleable: false,
        };
      }
      // slidePosition: 0 = 全開, 100 = 全閉
      const pos = typeof s.slidePosition === "number" ? s.slidePosition : undefined;
      const sub =
        pos === undefined
          ? ""
          : s.moving
            ? "動作中…"
            : pos <= 5
              ? "開いています"
              : pos >= 95
                ? "閉じています"
                : `${100 - pos}% 開`;
      return { on: pos !== undefined && pos < 95, sub, toggleable: false };
    }
    case "lock": {
      const locked = s.lockState === "locked";
      const state =
        s.lockState === "locked"
          ? "施錠中"
          : s.lockState === "unlocked"
            ? "解錠中"
            : s.lockState === "jammed"
              ? "エラー（詰まり）"
              : "";
      const door = s.doorState === "opened" || s.doorState === "open" ? " · ドア開" : "";
      return { on: locked, sub: state + door, toggleable: false, warn: !!s.lockState && !locked };
    }
    case "meter": {
      const co2 = typeof s.CO2 === "number" ? ` · CO₂ ${s.CO2}ppm` : "";
      return {
        on: true,
        sub: `${fmtNum(s.temperature)}℃ · ${fmtNum(s.humidity, 0)}%${co2}`,
        toggleable: false,
      };
    }
    case "sensor": {
      const t = d.deviceType;
      let on = false;
      let sub = "";
      if (t.includes("Contact")) {
        on = s.openState === "open" || s.openState === "timeOutNotClose";
        sub = s.openState === "open" ? "開" : s.openState === "timeOutNotClose" ? "開いたまま" : s.openState ? "閉" : "";
      } else if (t.includes("Water")) {
        on = s.status === 1;
        sub = s.status === 1 ? "漏水を検知" : "正常";
      } else {
        on = !!s.moveDetected;
        sub = s.moveDetected ? "動きあり" : "動きなし";
      }
      if (s.brightness === "bright" || s.brightness === "dim") {
        sub = `${sub} · ${s.brightness === "bright" ? "明るい" : "暗い"}`;
      }
      return { on, sub, toggleable: false, warn: on && !t.includes("Motion") };
    }
    case "vacuum": {
      const ws = typeof s.workingStatus === "string" ? s.workingStatus : "";
      return { on: !!ws && !/standby|charg|dormant/i.test(ws), sub: ws, toggleable: false };
    }
    default: {
      const sub = typeof s.temperature === "number" ? `${fmtNum(s.temperature)}℃ · ${fmtNum(s.humidity, 0)}%` : d.deviceType;
      return { on: false, sub, toggleable: false };
    }
  }
}

/** カーテン類の開閉コマンド */
export function curtainCommand(type: string, open: boolean): { command: string; parameter: unknown; patch?: Status } {
  if (type === "Blind Tilt") return { command: open ? "fullyOpen" : "closeUp", parameter: "default" };
  if (type === "Roller Shade") return { command: "setPosition", parameter: open ? 0 : 100, patch: { slidePosition: open ? 0 : 100 } };
  return { command: open ? "turnOn" : "turnOff", parameter: "default", patch: { slidePosition: open ? 0 : 100 } };
}

// ---------- 赤外線リモコン ----------

export type RemoteKind = "ac" | "tv" | "light" | "diy" | "generic";

export function remoteKindOf(type: string): RemoteKind {
  if (type.startsWith("DIY") || type === "Others") return "diy";
  if (type === "Air Conditioner") return "ac";
  if (["TV", "IPTV", "Streamer", "Set Top Box"].includes(type)) return "tv";
  if (type === "Light") return "light";
  return "generic";
}

export interface AcState {
  on: boolean;
  temp: number;
  mode: number;
  fan: number;
}

export const DEFAULT_AC: AcState = { on: false, temp: 26, mode: 2, fan: 1 };

export const AC_MODES = [
  { value: 1, label: "自動" },
  { value: 2, label: "冷房" },
  { value: 3, label: "除湿" },
  { value: 4, label: "送風" },
  { value: 5, label: "暖房" },
];

export const acParam = (ac: AcState) => `${ac.temp},${ac.mode},${ac.fan},${ac.on ? "on" : "off"}`;

/** 赤外線リモコンの「最後に送った状態」を保存する localStorage キー */
export const irKeys = (id: string) => ({ on: `ir:${id}:on`, ac: `ir:${id}:ac` });
