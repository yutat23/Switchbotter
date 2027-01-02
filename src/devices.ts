import { loadLocal, saveLocal, type Device, type IrRemote, type Status } from "./api";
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
  | "thermostat"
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

export type View = "all" | "rooms" | "history" | "favorite" | "group" | "scene" | "powered" | "attention" | Category;

export interface DeviceItem extends Device {
  kind: Kind;
  category: Category;
}

export interface RemoteItem extends IrRemote {
  category: "remote";
}

/** ハブやセンサーが測定する周囲の明るさ。段階数は機種によって異なる。 */
export function lightLevelMax(type: string) {
  switch (type.toLowerCase()) {
    case "presence sensor":
    case "hub 2": return 20;
    case "home climate panel": return 100;
    case "hub 3":
    case "hub 4": return 10;
    default: return null;
  }
}

export function ambientLight(d: DeviceItem, s: Status) {
  const max = lightLevelMax(d.deviceType);
  const level = max === 100 ? s.brightness : s.lightLevel;
  return max && Number.isInteger(level) && level >= 1 && level <= max ? `${level}/${max}` : null;
}

export function kindOf(type: string): Kind {
  const t = type.toLowerCase();
  if (t === "bot") return "bot";
  if (t.includes("lock")) return "lock";
  if (t.includes("plug") || t.includes("relay switch")) return "plug";
  if (t.includes("bulb") || t.includes("light") || t.includes("lamp")) return "light";
  if (t.includes("curtain") || t.includes("shade") || t.includes("blind")) return "curtain";
  if (t.includes("thermostat")) return "thermostat";
  if (t.includes("meter") || t === "woiosensor" || t === "home climate panel"
    || (t.startsWith("hub") && lightLevelMax(type))) return "meter";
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
  thermostat: "climate",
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
  thermostat: "thermo",
  sensor: "sensor",
  humidifier: "drop",
  fan: "fan",
  vacuum: "vacuum",
  hub: "hub",
  other: "hub",
};

export const VIEWS: { id: View; icon: IconName }[] = [
  { id: "all", icon: "home" },
  { id: "rooms", icon: "rooms" },
  { id: "history", icon: "chart" },
  { id: "favorite", icon: "star" },
  { id: "group", icon: "layers" },
  { id: "scene", icon: "sparkles" },
  { id: "powered", icon: "power" },
  { id: "attention", icon: "alert" },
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

// ---------- ラジエーターサーモスタット ----------

export const THERMOSTAT_MANUAL = 1;
export const THERMOSTAT_OFF = 2;
export const THERMOSTAT_TEMP_MIN = 4;
export const THERMOSTAT_TEMP_MAX = 35;

/** 選択できるモード（オフは電源トグルで操作する） */
export const THERMOSTAT_MODES: { value: number; key: MessageKey }[] = [
  { value: 0, key: "th.schedule" },
  { value: THERMOSTAT_MANUAL, key: "th.manual" },
  { value: 3, key: "th.eco" },
  { value: 4, key: "th.comfort" },
  { value: 5, key: "th.boost" },
];

/** 電源の状態は返らないため、モードから判定する */
const isThermostatOn = (s: Status) =>
  typeof s.mode === "number" ? s.mode !== THERMOSTAT_OFF : s.power === "on";

export function thermostatModeCommand(mode: number): { command: string; parameter: string; patch: Status } {
  return { command: "setMode", parameter: String(mode), patch: { mode } };
}

export function thermostatTempCommand(temp: number): { command: string; parameter: string } {
  return { command: "setManualModeTemperature", parameter: String(temp) };
}

/** 最後に送った設定温度を保存する localStorage キー */
export const thermostatTargetKey = (id: string) => `thermostat:${id}:target`;

// ---------- 状態の要約（タイル・サマリー・クイックパネルで共通） ----------

export const isPowerOn = (d: DeviceItem, s: Status) =>
  d.kind === "thermostat" ? isThermostatOn(s) :
  isDualRelay(d) ? s.switch1Status === 1 || s.switch2Status === 1 :
  d.kind === "plug" && "switchStatus" in s ? s.switchStatus === 1 :
  s.power === "on" || s.power === "partial";

export const isDualRelay = (d: DeviceItem) => /^relay switch 2pm$/i.test(d.deviceType);

/** Relay Switch 2PM には共通の default ではなく操作する回路の番号を送る。 */
export function relayCommand(channel: 1 | 2, on: boolean) {
  return {
    command: on ? "turnOn" : "turnOff",
    parameter: String(channel),
    patch: { [`switch${channel}Status`]: on ? 1 : 0 },
  };
}

/** 状態が判別できないときは、オフや正常と決めつけて操作を促さない。 */
export function hasKnownState(d: DeviceItem, s: Status) {
  if (s.onlineStatus === "offline") return false;
  switch (d.kind) {
    case "lock": return ["locked", "unlocked", "jammed", "latchBoltLocked"].includes(s.lockState);
    case "sensor":
      if (/contact/i.test(d.deviceType)) return ["open", "close", "closed", "timeOutNotClose"].includes(s.openState);
      if (/water/i.test(d.deviceType)) return s.status === 0 || s.status === 1;
      if (/presence/i.test(d.deviceType)) return typeof s.detected === "boolean";
      return typeof s.moveDetected === "boolean";
    case "thermostat": return (Number.isInteger(s.mode) && s.mode >= 0 && s.mode <= 5)
      || (s.mode === null && s.power === "on");
    case "curtain": return Number.isFinite(s.slidePosition) && s.slidePosition >= 0 && s.slidePosition <= 100;
    case "bot":
      if (s.deviceMode !== "switchMode") return ["pressMode", "customizeMode"].includes(s.deviceMode);
      return s.power === "on" || s.power === "off";
    case "plug":
      if (isDualRelay(d)) return [0, 1].includes(s.switch1Status) && [0, 1].includes(s.switch2Status);
      if ("switchStatus" in s) return [0, 1].includes(s.switchStatus);
      return s.power === "on" || s.power === "off";
    case "light": case "fan": case "humidifier": return ["on", "off", "partial"].includes(s.power);
    case "meter": return [s.temperature, s.humidity, s.CO2].some(Number.isFinite) || !!ambientLight(d, s);
    default: return true;
  }
}

/** ON/OFF 操作で楽観的に反映する状態 */
export function powerPatch(d: DeviceItem, s: Status, on: boolean): Status {
  // オンにした後のモードは API から取得するまで分からないので、いったん不明（null）にする
  if (d.kind === "thermostat") return on ? { mode: null, power: "on" } : { mode: THERMOSTAT_OFF };
  if (d.kind === "plug" && "switchStatus" in s) return { switchStatus: on ? 1 : 0 };
  return { power: on ? "on" : "off" };
}

export const isLowBattery = (s: Status) => typeof s.battery === "number" && s.battery >= 0 && s.battery <= 20;

export function plugWatts(s: Status) {
  if (Number.isFinite(s.switch1Power) && Number.isFinite(s.switch2Power)) return s.switch1Power + s.switch2Power;
  return typeof s.weight === "number" ? s.weight : typeof s.power === "number" ? s.power : undefined;
}

export const fmtNum = (n: unknown, digits = 1) =>
  typeof n === "number" && Number.isFinite(n) ? n.toFixed(digits).replace(/\.0$/, "") : "--";

export interface StatusEntry {
  data?: Status;
  loading?: boolean;
  /** 最後の状態取得または操作の反映時刻（ミリ秒）。 */
  at?: number;
  /** 施錠・解錠の送信後、実際の状態を確認している間。 */
  confirming?: boolean;
  /** 最後の確認でも実際の施錠状態が要求と違っていた。 */
  lockMismatch?: boolean;
  /** Rust から返ったエラー（表示時に翻訳する） */
  error?: unknown;
}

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

export function meterSummary(d: DeviceItem, s: Status, t: TFn, includeTemp = true) {
  const values: string[] = [];
  if (includeTemp && Number.isFinite(s.temperature)) values.push(`${fmtNum(s.temperature)}℃`);
  if (Number.isFinite(s.humidity)) values.push(`${fmtNum(s.humidity, 0)}%`);
  if (Number.isFinite(s.CO2)) values.push(`CO₂ ${s.CO2} ppm`);
  const light = ambientLight(d, s);
  if (light) values.push(`${t("hist.light")} ${light}`);
  return values.join(" · ");
}

export function summarize(d: DeviceItem, s: Status, t: TFn): Summary {
  if (!hasKnownState(d, s)) return { on: false, sub: t("st.unknown"), toggleable: false, warn: true };
  const onOff = (on: boolean, extra = "") => t(on ? "st.on" : "st.off") + extra;
  switch (d.kind) {
    case "bot": {
      const on = isPowerOn(d, s);
      const sw = s.deviceMode === "switchMode";
      return { on, sub: sw ? onOff(on) : t("st.pressMode"), toggleable: sw };
    }
    case "plug": {
      const on = isPowerOn(d, s);
      const watt = plugWatts(s);
      if (isDualRelay(d)) {
        return { on, sub: `1 · ${onOff(s.switch1Status === 1)}　2 · ${onOff(s.switch2Status === 1)}`, toggleable: false };
      }
      return { on, sub: onOff(on, watt !== undefined ? ` · ${fmtNum(watt)} W` : ""), toggleable: true };
    }
    case "light": {
      const on = isPowerOn(d, s);
      const parts: string[] = [];
      if (on) {
        if (typeof s.brightness === "number") parts.push(`${s.brightness}%`);
        const caps = lightCapabilities(d.deviceType);
        const mode = resolveLightMode(d.deviceId, s, caps);
        if (mode === "temp") {
          const ct = parseColorTemp(s);
          if (ct) parts.push(`${ct}K`);
        }
      }
      return { on, sub: onOff(on, parts.length ? ` · ${parts.join(" · ")}` : ""), toggleable: true };
    }
    case "humidifier":
    case "fan": {
      const on = isPowerOn(d, s);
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
            : s.lockState === "latchBoltLocked"
              ? t("st.latch")
              : s.lockState === "jammed"
                ? t("st.jammed")
                : "";
      const door = s.doorState === "opened" || s.doorState === "open" ? ` · ${t("st.doorOpen")}` : "";
      return { on: locked, sub: state + door, toggleable: false, warn: !!door || (!!s.lockState && !locked) };
    }
    case "meter":
      return { on: true, sub: meterSummary(d, s, t), toggleable: false };
    case "thermostat": {
      const on = isPowerOn(d, s);
      const mode = THERMOSTAT_MODES.find((m) => m.value === s.mode);
      const temp = typeof s.temperature === "number" ? ` · ${fmtNum(s.temperature)}℃` : "";
      return { on, sub: (mode ? t(mode.key) : onOff(on)) + temp, toggleable: true };
    }
    case "sensor": {
      const type = d.deviceType;
      let on = false;
      let sub = "";
      if (/contact/i.test(type)) {
        on = s.openState === "open" || s.openState === "timeOutNotClose";
        sub =
          s.openState === "open"
            ? t("st.contactOpen")
            : s.openState === "timeOutNotClose"
              ? t("st.contactOpenLong")
              : s.openState
                ? t("st.contactClosed")
                : "";
      } else if (/water/i.test(type)) {
        on = s.status === 1;
        sub = s.status === 1 ? t("st.leak") : t("st.normal");
      } else if (/presence/i.test(type)) {
        on = s.detected;
        const light = ambientLight(d, s);
        sub = t(on ? "st.present" : "st.absent") + (light ? ` · ${t("hist.light")} ${light}` : "");
      } else {
        on = !!s.moveDetected;
        sub = s.moveDetected ? t("st.motion") : t("st.noMotion");
      }
      if (s.brightness === "bright" || s.brightness === "dim") {
        sub = `${sub} · ${t(s.brightness === "bright" ? "st.bright" : "st.dim")}`;
      }
      return { on, sub, toggleable: false, warn: on && /contact|water/i.test(type) };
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

// ---------- 照明の色・色温度 ----------

export interface LightCaps {
  brightness: boolean;
  color: boolean;
  colorTemp: boolean;
}

export const COLOR_TEMP_MIN = 2700;
export const COLOR_TEMP_MAX = 6500;

/** デバイス種別ごとの照明コントロール対応状況 */
export function lightCapabilities(type: string): LightCaps {
  const t = type.toLowerCase();
  if (t.includes("candle")) {
    return { brightness: true, color: false, colorTemp: false };
  }
  if (t.includes("ceiling")) {
    return { brightness: true, color: false, colorTemp: true };
  }
  if (t === "strip light") {
    return { brightness: true, color: true, colorTemp: false };
  }
  return { brightness: true, color: true, colorTemp: true };
}

export interface Rgb {
  r: number;
  g: number;
  b: number;
}

/** SwitchBot API の "R:G:B" 文字列を RGB に変換する */
export function parseRgb(raw: unknown): Rgb | null {
  if (typeof raw !== "string" || !/^\s*\d+\s*:\s*\d+\s*:\s*\d+\s*$/.test(raw)) return null;
  const parts = raw.split(":").map((x) => Number(x.trim()));
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n) || n < 0 || n > 255)) return null;
  const [r, g, b] = parts.map((n) => Math.round(n));
  if (r === 0 && g === 0 && b === 0) return null;
  return { r, g, b };
}

/** ステータスから有効な色温度（2700〜6500K）を取り出す */
export function parseColorTemp(s: Status): number | null {
  const ct = s.colorTemperature;
  if (!Number.isFinite(ct) || ct < COLOR_TEMP_MIN || ct > COLOR_TEMP_MAX) return null;
  return Math.round(ct);
}

export function rgbToHex({ r, g, b }: Rgb): string {
  const hex = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, "0");
  return `#${hex(r)}${hex(g)}${hex(b)}`;
}

export function hexToRgb(hex: string): Rgb | null {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

export function rgbToCss({ r, g, b }: Rgb): string {
  return `rgb(${r}, ${g}, ${b})`;
}

/** 色温度（2700〜6500K）を UI 表示用の RGB 色へ近似変換する */
export function kelvinToRgb(k: number): Rgb {
  const clamped = Math.max(COLOR_TEMP_MIN, Math.min(COLOR_TEMP_MAX, k));
  const t = (clamped - COLOR_TEMP_MIN) / (COLOR_TEMP_MAX - COLOR_TEMP_MIN);
  // 2700K: 暖色アンバー (255, 178, 92) → 4600K: 温白色 (255, 236, 210) → 6500K: 昼光色 (212, 232, 255)
  if (t <= 0.5) {
    const u = t * 2;
    return {
      r: 255,
      g: Math.round(178 + (236 - 178) * u),
      b: Math.round(92 + (210 - 92) * u),
    };
  }
  const u = (t - 0.5) * 2;
  return {
    r: Math.round(255 + (205 - 255) * u),
    g: Math.round(236 + (228 - 236) * u),
    b: Math.round(210 + (255 - 210) * u),
  };
}

/** 背景色に対して読みやすい文字色（白 or 濃いグレー）を返す */
export function contrastInk({ r, g, b }: Rgb): string {
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return lum > 0.74 ? "#1d1d1f" : "#ffffff";
}

export type LightMode = "color" | "temp";

let lightModesCache: Record<string, LightMode> | null = null;
if (typeof window !== "undefined") {
  window.addEventListener("storage", (e) => {
    if (e.key === "lightModes") lightModesCache = null;
  });
}
function loadLightModes(): Record<string, LightMode> {
  if (!lightModesCache) lightModesCache = loadLocal<Record<string, LightMode>>("lightModes", {});
  return lightModesCache;
}

/** 最後に選んだ照明モード（カラー / 色温度）を記録する（API が両方の値を同時に返す機種向け） */
export function rememberLightMode(deviceId: string, mode: LightMode) {
  const map = { ...loadLightModes(), [deviceId]: mode };
  lightModesCache = map;
  saveLocal("lightModes", map);
}

/** ステータスと操作履歴から、現在カラーモードか色温度モードかを判定する */
export function resolveLightMode(deviceId: string, s: Status, caps: LightCaps): LightMode | null {
  const ct = caps.colorTemp ? parseColorTemp(s) : null;
  const rgb = caps.color ? parseRgb(s.color) : null;
  if (ct !== null && !rgb) return "temp";
  if (rgb && ct === null) return "color";
  if (ct !== null && rgb) {
    const hint = loadLightModes()[deviceId];
    if (hint === "color" || hint === "temp") return hint;
    // 両方あり履歴がない場合：255:255:255 でなければカラー優先、白なら色温度優先
    return rgb.r === 255 && rgb.g === 255 && rgb.b === 255 ? "temp" : "color";
  }
  return null;
}

/** 照明の現在状態から UI 表示用の発光色を求める */
export function lightSwatchRgb(deviceId: string, s: Status, caps: LightCaps): Rgb | null {
  const mode = resolveLightMode(deviceId, s, caps);
  if (mode === "temp") {
    const ct = parseColorTemp(s);
    return ct !== null ? kelvinToRgb(ct) : null;
  }
  if (mode === "color") return parseRgb(s.color);
  return null;
}

/** 照明の色（RGB）を指定するコマンド */
export function colorCommand(rgb: Rgb): { command: string; parameter: string; patch: Status } {
  const r = Math.max(0, Math.min(255, Math.round(rgb.r)));
  const g = Math.max(0, Math.min(255, Math.round(rgb.g)));
  const b = Math.max(0, Math.min(255, Math.round(rgb.b)));
  const param = `${r}:${g}:${b}`;
  return { command: "setColor", parameter: param, patch: { color: param, power: "on" } };
}

/** 照明の色温度（2700〜6500K）を指定するコマンド */
export function colorTempCommand(kelvin: number): { command: string; parameter: string; patch: Status } {
  const k = Math.max(COLOR_TEMP_MIN, Math.min(COLOR_TEMP_MAX, Math.round(kelvin)));
  return { command: "setColorTemperature", parameter: String(k), patch: { colorTemperature: k, power: "on" } };
}

export const COLOR_TEMP_PRESETS = [
  { kelvin: 2700, key: "light.warm" as MessageKey },
  { kelvin: 4000, key: "light.neutral" as MessageKey },
  { kelvin: 6500, key: "light.cool" as MessageKey },
] as const;

export const COLOR_PRESETS: Rgb[] = [
  { r: 255, g: 59, b: 48 },   // Red
  { r: 255, g: 149, b: 0 },   // Orange
  { r: 255, g: 204, b: 0 },   // Yellow
  { r: 52, g: 199, b: 89 },   // Green
  { r: 0, g: 199, b: 190 },   // Mint/Teal
  { r: 50, g: 173, b: 230 },  // Cyan
  { r: 0, g: 122, b: 255 },   // Blue
  { r: 88, g: 86, b: 214 },   // Indigo
  { r: 175, g: 82, b: 222 },  // Purple
  { r: 255, g: 45, b: 85 },   // Pink
];

/** グループに含められる操作可能な物理デバイスか */
export function isGroupableDevice(d: DeviceItem): boolean {
  if (d.enableCloudService === false || isDualRelay(d)) return false;
  return ["light", "plug", "bot", "humidifier", "fan", "curtain"].includes(d.kind);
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
