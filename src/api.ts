import { invoke as tauriInvoke } from "@tauri-apps/api/core";
import type { Sample } from "./history";

/** Tauri 外（ブラウザ）で開いたときはデモデータで動かす */
export const inTauri = "__TAURI_INTERNALS__" in window;
const invoke = async <T,>(cmd: string, args?: Record<string, unknown>): Promise<T> => {
  if (inTauri) return tauriInvoke<T>(cmd, args);
  const { mockInvoke } = await import("./mock");
  return mockInvoke(cmd, args) as Promise<T>;
};

// ---------- SwitchBot API の型 ----------

export interface Device {
  deviceId: string;
  deviceName: string;
  deviceType: string;
  enableCloudService?: boolean;
  hubDeviceId?: string;
}

export interface IrRemote {
  deviceId: string;
  deviceName: string;
  remoteType: string;
  hubDeviceId?: string;
}

export interface DeviceList {
  deviceList: Device[];
  infraredRemoteList: IrRemote[];
}

export interface Scene {
  sceneId: string;
  sceneName: string;
}

export interface Recording {
  background: boolean;
  count: number;
  failed: string[];
}

/** デバイスのステータス（デバイス種別ごとに中身が異なる） */
export type Status = Record<string, any>;

export const isRecord = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === "object" && !Array.isArray(v);

/** 同じアカウントで続けても失敗する応答。個別の機器のオフラインとは区別する。 */
export const isAccountError = (error: unknown) =>
  isRecord(error) && typeof error.code === "string"
    && ["auth", "authOrLimit", "noCredentials", "rateLimit"].includes(error.code);

const validId = (v: unknown): v is string =>
  typeof v === "string" && !!v.trim() && !(v in Object.prototype);

/** 通信異常や壊れたキャッシュを「機器なし」「すべてオフ」として扱わない。 */
export function parseDeviceList(value: unknown): DeviceList | null {
  if (!isRecord(value) || !Array.isArray(value.deviceList)) return null;
  const remotes = value.infraredRemoteList ?? [];
  const seen = new Set<string>();
  function valid(item: unknown, type: string) {
    if (!isRecord(item) || !validId(item.deviceId) || seen.has(item.deviceId)
      || typeof item.deviceName !== "string" || typeof item[type] !== "string"
      || (item.enableCloudService != null && typeof item.enableCloudService !== "boolean")) return false;
    seen.add(item.deviceId);
    return true;
  }
  if (!value.deviceList.every((d) => valid(d, "deviceType"))
    || !Array.isArray(remotes) || !remotes.every((r) => valid(r, "remoteType"))) return null;
  return { deviceList: value.deviceList, infraredRemoteList: remotes };
}

export function parseScenes(value: unknown): Scene[] | null {
  if (!Array.isArray(value) || !value.every((s) =>
    isRecord(s) && validId(s.sceneId) && typeof s.sceneName === "string")) return null;
  return [...new Map(value.map((s) => [s.sceneId, s])).values()];
}

function required<T>(value: T | null): T {
  if (value === null) throw { code: "invalidResponse" };
  return value;
}

export function measurement(value: unknown, min: number, max: number) {
  return typeof value === "number" && min <= value && value <= max ? value : null;
}

export function parseStatus(id: string, value: unknown): Status {
  if (!isRecord(value) || !Object.keys(value).length || (value.deviceId != null && value.deviceId !== id)) {
    throw { code: "invalidResponse" };
  }
  if (value.onlineStatus === "offline") throw { code: "api", status: 161 };
  const status = { ...value };
  // 正しい項目まで捨てないよう、壊れた数値だけを取り除く。
  const check = (key: string, lo: number, hi: number) => {
    if (key in status && measurement(status[key], lo, hi) === null) delete status[key];
  };
  check("temperature", -273.15, 1000);
  check("humidity", 0, 100);
  check("CO2", 0, 9999);
  check("battery", 0, 100);
  if (status.brightness !== "bright" && status.brightness !== "dim") check("brightness", 0, 100);
  // Lock Pro / Lite と Ultra 系で状態名の語尾が異なる。
  if (status.lockState === "lock") status.lockState = "locked";
  if (status.lockState === "unlock") status.lockState = "unlocked";
  if (status.power === "ON" || status.power === "OFF") status.power = status.power.toLowerCase();
  return status;
}

// ---------- Rust 側コマンドの呼び出し ----------

export const api = {
  hasCredentials: () => invoke<boolean>("has_credentials"),
  saveCredentials: async (token: string, secret: string) =>
    required(parseDeviceList(await invoke("save_credentials", { token, secret }))),
  clearCredentials: () => invoke<void>("clear_credentials"),
  getDevices: async () => required(parseDeviceList(await invoke("get_devices"))),
  getStatus: async (deviceId: string) => parseStatus(deviceId, await invoke("get_device_status", { deviceId })),
  /** 省略した項目は保存済みの値を保つ。両方を省略したときは読み取りのみ。 */
  configureHistory: (background?: boolean, deviceIds?: string[]) =>
    invoke<Recording>("configure_history", { background, deviceIds }),
  /** since（秒）以降の環境の記録を古い順に取得する */
  getHistory: (deviceId: string, since: number) => invoke<Sample[]>("get_history", { deviceId, since }),
  saveHistoryCsv: async (csv: string) => {
    if (inTauri) return invoke<boolean>("save_history_csv", { csv });
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const anchor = document.createElement("a");
    anchor.download = "Switchbotter.csv";
    anchor.href = url;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return true;
  },
  clearHistory: () => invoke<void>("clear_history"),
  sendCommand: (
    deviceId: string,
    command: string,
    parameter: unknown = "default",
    commandType = "command",
  ) => invoke<unknown>("send_command", { deviceId, command, parameter, commandType }),
  getScenes: async () => required(parseScenes(await invoke("get_scenes"))),
  executeScene: (sceneId: string) => invoke<unknown>("execute_scene", { sceneId }),
  isVibrancy: () => invoke<boolean>("is_vibrancy_enabled"),
  openMainWindow: () => invoke<void>("open_main_window"),
  hideTrayPanel: () => invoke<void>("hide_tray_panel"),
  setIdleReleaseReady: (ready: boolean) => invoke<void>("set_idle_release_ready", { ready }),
  releaseIdleWindow: (generation?: number) => invoke<void>("release_idle_window", { generation }),
  getAutostart: () => invoke<boolean>("get_autostart"),
  setAutostart: (enabled: boolean) => invoke<void>("set_autostart", { enabled }),
  setTrayLabels: (open: string, quit: string) => invoke<void>("set_tray_labels", { open, quit }),
  openGithub: (page: "repository" | "newIssue") => invoke<void>("open_github", { page }),
};

export { loadChoice, loadLocal, saveLocal } from "./storage";

export const isMac = navigator.userAgent.includes("Mac");
