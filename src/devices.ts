import type { Device, IrRemote, Status } from "./api";
import type { IconName } from "./components/Icon";
import type { MessageKey, TFn } from "./i18n";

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

export const VIEWS: { id: View; icon: IconName }[] = [
  { id: "all", icon: "grid" },
  { id: "favorite", icon: "star" },
  { id: "scene", icon: "sparkles" },
  { id: "light", icon: "bulb" },
  { id: "switch", icon: "plug" },
  { id: "curtain", icon: "curtain" },
  { id: "lock", icon: "lock" },
  { id: "climate", icon: "thermo" },
  { id: "sensor", icon: "sensor" },
  { id: "appliance", icon: "fan" },
  { id: "remote", icon: "remote" },
  { id: "hub", icon: "hub" },
];

/** ビュー（カテゴリ）の表示名の辞書キー */
export const viewKey = (v: View) => `view.${v}` as MessageKey;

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

export function summarize(d: DeviceItem, s: Status, t: TFn): Summary {
  const onOff = (on: boolean, extra = "") => t(on ? "st.on" : "st.off") + extra;
  switch (d.kind) {
    case "bot": {
      const on = isPowerOn(s);
      const sw = s.deviceMode === "switchMode";
      return { on, sub: sw ? onOff(on) : t("st.pressMode"), toggleable: sw };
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
      const h = typeof s.humidity === "number" ? ` · ${t("st.humidity", { n: s.humidity })}` : "";
      return { on, sub: onOff(on, h), toggleable: true };
    }
    case "curtain": {
      if (d.deviceType === "Blind Tilt") {
        const pos = s.slidePosition;
        return {
          on: typeof pos === "number" && pos !== 0 && pos !== 100,
          sub: typeof pos === "number" ? t("st.angle", { n: pos }) : "",
          toggleable: false,
        };
      }
      // slidePosition: 0 = 全開, 100 = 全閉
      const pos = typeof s.slidePosition === "number" ? s.slidePosition : undefined;
      const sub =
        pos === undefined
          ? ""
          : s.moving
            ? t("st.moving")
            : pos <= 5
              ? t("st.open")
              : pos >= 95
                ? t("st.closed")
                : t("st.percentOpen", { n: 100 - pos });
      return { on: pos !== undefined && pos < 95, sub, toggleable: false };
    }
    case "lock": {
      const locked = s.lockState === "locked";
      const state =
        s.lockState === "locked"
          ? t("st.locked")
          : s.lockState === "unlocked"
            ? t("st.unlocked")
            : s.lockState === "jammed"
              ? t("st.jammed")
              : "";
      const door = s.doorState === "opened" || s.doorState === "open" ? ` · ${t("st.doorOpen")}` : "";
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
      const type = d.deviceType;
      let on = false;
      let sub = "";
      if (type.includes("Contact")) {
        on = s.openState === "open" || s.openState === "timeOutNotClose";
        sub =
          s.openState === "open"
            ? t("st.contactOpen")
            : s.openState === "timeOutNotClose"
              ? t("st.contactOpenLong")
              : s.openState
                ? t("st.contactClosed")
                : "";
      } else if (type.includes("Water")) {
        on = s.status === 1;
        sub = s.status === 1 ? t("st.leak") : t("st.normal");
      } else {
        on = !!s.moveDetected;
        sub = s.moveDetected ? t("st.motion") : t("st.noMotion");
      }
      if (s.brightness === "bright" || s.brightness === "dim") {
        sub = `${sub} · ${t(s.brightness === "bright" ? "st.bright" : "st.dim")}`;
      }
      return { on, sub, toggleable: false, warn: on && !type.includes("Motion") };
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

/** 照明の明るさ（1〜100%）を指定するコマンド。明るさを変えると点灯するので power も on にする */
export function brightnessCommand(v: number): { command: string; parameter: unknown; patch: Status } {
  return { command: "setBrightness", parameter: String(v), patch: { brightness: v, power: "on" } };
}

/** 一時停止に対応するカーテン */
export const curtainCanPause = (type: string) => type === "Curtain" || type === "Curtain3";

/** 開き具合を指定できるカーテン（ブラインドポールは角度なので対象外） */
export const curtainHasPosition = (type: string) => type !== "Blind Tilt";

/** 開き具合（%、100 = 全開）を指定して動かすコマンド。API の slidePosition は 0 = 全開・100 = 全閉 */
export function curtainPositionCommand(type: string, openPercent: number): { command: string; parameter: unknown; patch: Status } {
  const closed = 100 - openPercent;
  return {
    command: "setPosition",
    parameter: type === "Roller Shade" ? closed : `0,ff,${closed}`,
    patch: { slidePosition: closed },
  };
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

export const AC_MODES: { value: number; key: MessageKey }[] = [
  { value: 1, key: "ac.auto" },
  { value: 2, key: "ac.cool" },
  { value: 3, key: "ac.dry" },
  { value: 4, key: "ac.fan" },
  { value: 5, key: "ac.heat" },
];

export const AC_FANS: { value: number; key: MessageKey }[] = [
  { value: 1, key: "fan.auto" },
  { value: 2, key: "fan.low" },
  { value: 3, key: "fan.mid" },
  { value: 4, key: "fan.high" },
];

export const acParam = (ac: AcState) => `${ac.temp},${ac.mode},${ac.fan},${ac.on ? "on" : "off"}`;

/** 赤外線リモコンの「最後に送った状態」を保存する localStorage キー */
export const irKeys = (id: string) => ({ on: `ir:${id}:on`, ac: `ir:${id}:ac` });
