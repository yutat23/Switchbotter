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

/** デバイスのステータス（デバイス種別ごとに中身が異なる） */
export type Status = Record<string, any>;

// ---------- Rust 側コマンドの呼び出し ----------

export const api = {
  hasCredentials: () => invoke<boolean>("has_credentials"),
  saveCredentials: (token: string, secret: string) =>
    invoke<void>("save_credentials", { token, secret }),
  clearCredentials: () => invoke<void>("clear_credentials"),
  getDevices: () => invoke<DeviceList>("get_devices"),
  getStatus: (deviceId: string) => invoke<Status>("get_device_status", { deviceId }),
  configureHistory: (background: boolean, deviceIds: string[]) =>
    invoke<void>("configure_history", { background, deviceIds }),
  /** since（秒）以降の温湿度の記録を古い順に取得する */
  getHistory: (deviceId: string, since: number) => invoke<Sample[]>("get_history", { deviceId, since }),
  clearHistory: () => invoke<void>("clear_history"),
  sendCommand: (
    deviceId: string,
    command: string,
    parameter: unknown = "default",
    commandType = "command",
  ) => invoke<unknown>("send_command", { deviceId, command, parameter, commandType }),
  getScenes: () => invoke<Scene[]>("get_scenes"),
  executeScene: (sceneId: string) => invoke<unknown>("execute_scene", { sceneId }),
  isVibrancy: () => invoke<boolean>("is_vibrancy_enabled"),
  openMainWindow: () => invoke<void>("open_main_window"),
  hideTrayPanel: () => invoke<void>("hide_tray_panel"),
  getAutostart: () => invoke<boolean>("get_autostart"),
  setAutostart: (enabled: boolean) => invoke<void>("set_autostart", { enabled }),
  setTrayLabels: (open: string, quit: string) => invoke<void>("set_tray_labels", { open, quit }),
};

/** クイックパネルで操作したことをメインウィンドウに伝えるイベント */
export interface DeviceCommandEvent {
  id: string;
  patch?: Status;
  physical: boolean;
}

// ---------- localStorage（失敗しても動くように） ----------

export function loadLocal<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw == null ? fallback : (JSON.parse(raw) as T);
  } catch {
    return fallback;
  }
}

export function saveLocal(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* 保存できなくても動作は継続 */
  }
}

export const isMac = navigator.userAgent.includes("Mac");
