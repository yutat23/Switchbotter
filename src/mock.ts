// ブラウザ（Tauri 外）で開いたときに使うデモ用データ。UI 開発・確認とスクリーンショット用。
// デバイス名はブラウザの言語が日本語なら日本語、それ以外は英語にする。
import type { Sample } from "./history";
import { loadLocal, saveLocal } from "./storage";
import type { Room } from "./rooms";

const params = new URLSearchParams(location.search);
const ja = (params.get("lang") ?? navigator.language).toLowerCase().startsWith("ja");
const name = (jaName: string, enName: string) => (ja ? jaName : enName);

const devices = {
  deviceList: [
    { deviceId: "L1", deviceName: name("リビング照明", "Living Room Light"), deviceType: "Ceiling Light", enableCloudService: true },
    { deviceId: "L2", deviceName: name("テープライト", "LED Strip"), deviceType: "Strip Light", enableCloudService: true },
    { deviceId: "L3", deviceName: name("デスク電球 E26", "Desk Bulb E26"), deviceType: "Color Bulb", enableCloudService: true },
    { deviceId: "L4", deviceName: name("間接照明 E26", "Floor Bulb E26"), deviceType: "Color Bulb", enableCloudService: true },
    { deviceId: "P1", deviceName: name("電気ケトル", "Kettle"), deviceType: "Plug Mini (JP)", enableCloudService: true },
    { deviceId: "B1", deviceName: name("給湯器スイッチ", "Water Heater"), deviceType: "Bot", enableCloudService: true },
    { deviceId: "C1", deviceName: name("寝室カーテン", "Bedroom Curtain"), deviceType: "Curtain3", enableCloudService: true },
    { deviceId: "K1", deviceName: name("玄関", "Front Door"), deviceType: "Smart Lock Pro", enableCloudService: true },
    { deviceId: "M1", deviceName: name("リビング", "Living Room"), deviceType: "Meter Pro(CO2)", enableCloudService: true },
    { deviceId: "M2", deviceName: name("寝室", "Bedroom"), deviceType: "MeterPlus", enableCloudService: true },
    { deviceId: "T1", deviceName: name("書斎ラジエーター", "Study Radiator"), deviceType: "Smart Radiator Thermostat", enableCloudService: true },
    { deviceId: "S1", deviceName: name("窓センサー", "Window Sensor"), deviceType: "Contact Sensor", enableCloudService: true },
    { deviceId: "H1", deviceName: name("ハブ2", "Hub 2"), deviceType: "Hub 2", enableCloudService: true },
    { deviceId: "H2", deviceName: name("ハブミニ", "Hub Mini"), deviceType: "Hub Mini", enableCloudService: false },
  ],
  infraredRemoteList: [
    { deviceId: "I1", deviceName: name("リビングエアコン", "Living Room AC"), remoteType: "Air Conditioner" },
    { deviceId: "I2", deviceName: name("テレビ", "TV"), remoteType: "TV" },
    { deviceId: "I3", deviceName: name("扇風機", "Fan"), remoteType: "DIY Fan" },
  ],
};

const statuses: Record<string, Record<string, unknown>> = {
  L1: { power: "on", brightness: 80, colorTemperature: 4200 },
  L2: { power: "off", brightness: 40, color: "175:82:222" },
  L3: { power: "on", brightness: 75, color: "255:149:0", colorTemperature: 0 },
  L4: { power: "on", brightness: 60, colorTemperature: 2700 },
  P1: { power: "on", weight: 1240, voltage: 100 },
  B1: { power: "off", deviceMode: "pressMode", battery: 88 },
  C1: { slidePosition: 30, moving: false, battery: 64 },
  K1: { lockState: "lock", doorState: "closed", battery: 15 },
  M1: { temperature: 23.4, humidity: 48, CO2: 612, battery: 100 },
  M2: { temperature: 21, humidity: 55, battery: 72 },
  T1: { temperature: 20.5, mode: 1, battery: 85 },
  S1: { openState: "close", brightness: "bright", battery: 90 },
  H1: { temperature: 23.1, humidity: 47, lightLevel: 14 },
};

if (params.has("extra")) {
  devices.deviceList.push(
    { deviceId: "P2", deviceName: name("廊下リレー", "Hallway Relay"), deviceType: "Relay Switch 2PM", enableCloudService: true },
    { deviceId: "S2", deviceName: name("在室センサー", "Presence"), deviceType: "Presence Sensor", enableCloudService: true },
    { deviceId: "M3", deviceName: name("書斎パネル", "Study Panel"), deviceType: "Home Climate Panel", enableCloudService: true },
  );
  statuses.P2 = { switch1Status: 1, switch2Status: 0 };
  statuses.S2 = { detected: true, lightLevel: 15, battery: 90 };
  statuses.M3 = { temperature: 21.8, humidity: 50, brightness: 74, battery: 65 };
}
const offline = new Set(params.get("offline")?.split(","));
let configured = !params.has("setup");
let keychainError = params.has("keychain-error");
let autostart = false;
let cleared = false;
let configError = params.has("config-error");
const failWrite = new Set(params.get("write-error")?.split(",").filter(Boolean));
const failedWrites = new Set<string>();

/** デモ用の履歴。1日の温度変化をまねた値を10分ごとに作り、途中に記録の途切れを入れる */
function mockHistory(id: string, since: number) {
  const cur = statuses[id] ?? {};
  const now = Math.floor(Date.now() / 1000);
  const out: Sample[] = [];
  const last = now - now % 600;
  const phase = id === "M2" ? 1.1 : id === "H1" ? 0.4 : 0;
  for (let at = Math.ceil(since / 600) * 600; at <= last; at += 600) {
    const hoursAgo = (now - at) / 3600;
    if (hoursAgo > 9 && hoursAgo < 12) continue;
    const day = (at / 86400) * 2 * Math.PI + phase;
    const wave = Math.sin(day) + 0.3 * Math.sin(at / 5000 + phase) + 0.4 * Math.sin(at / 200000);
    const value = (key: string, size: number, digits: number, trend = wave) => {
      if (typeof cur[key] !== "number") return null;
      const delta = trend * size * Math.min(1, (last - at) / 7200);
      return Number((cur[key] + delta).toFixed(digits));
    };
    const light = id === "M3" ? value("brightness", 15, 0) : value("lightLevel", 5, 0);
    out.push([
      at, value("temperature", 1.8, 1), value("humidity", -6, 0, wave + Math.sin(at / 3400) * 0.25),
      value("CO2", 145, 0, Math.cos(day * 2) + Math.sin(day * 5) * 0.5 + Math.sin(at / 2200) * 0.4),
      light === null ? null : Math.min(id === "M3" ? 100 : 20, Math.max(1, light)),
    ]);
  }
  return out;
}

const scenes = [
  { sceneId: "sc1", sceneName: name("おはよう", "Good Morning") },
  { sceneId: "sc2", sceneName: name("おやすみ", "Good Night") },
  { sceneId: "sc3", sceneName: name("外出", "Away") },
];

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

// メインとトレイを別タブで開いても、同じデモ機器を操作できるようにする。
const demoKey = (id: string) => `demo:device:${id}`;
const demoStatus = (id: string) => ({ ...loadLocal(demoKey(id), statuses[id]) });

try {
  // ?rooms は初回のデモ専用。編集・削除済みの部屋は上書きしない。
  if (params.has("rooms") && localStorage.getItem("rooms") == null) {
    const rooms: Room[] = [
      {
        id: "room:living", name: name("リビング", "Living room"),
        deviceIds: ["L1", "L2", "M1", "H1", "I1", "I2"],
        sources: { temperature: "M1", humidity: "M1", light: "H1" },
      },
      {
        id: "room:bedroom", name: name("寝室", "Bedroom"),
        deviceIds: ["M2", "C1", "S1", "L4"], sources: {},
      },
    ];
    localStorage.setItem("rooms", JSON.stringify(rooms));
  }
  // デモ用：お気に入りが未設定なら初期値を入れておく
  if (localStorage.getItem("favorites") == null) {
    localStorage.setItem("favorites", JSON.stringify(["L1", "P1", "K1", "C1", "M1", "I1"]));
  }
  // スクリーンショット用（?shot）：エアコンを運転中にしておく
  if (params.has("shot")) {
    localStorage.setItem("ir:I1:ac", JSON.stringify({ on: true, temp: 26, mode: 2, fan: 1 }));
    // ヘッドレスブラウザは狭いウィンドウを作れないため、パネルは実寸に固定して撮る
    if (location.hash === "#tray") document.body.style.cssText += "width:340px;height:520px;";
  }
} catch {
  /* 無視 */
}

export async function mockInvoke(cmd: string, args: Record<string, any> = {}): Promise<any> {
  await wait(cmd === "get_history" ? 0 : 160);
  switch (cmd) {
    case "has_credentials":
      if (keychainError) {
        keychainError = false;
        throw { code: "keychain", detail: "Demo" };
      }
      return configured;
    case "save_credentials":
      configured = true;
      return devices;
    case "clear_credentials":
      configured = false;
      saveLocal("historyBackground", false);
      for (const id of Object.keys(statuses)) localStorage.removeItem(demoKey(id));
      return;
    case "is_vibrancy_enabled":
      return false;
    case "get_autostart":
      return autostart;
    case "set_autostart":
      autostart = args.enabled;
      return;
    case "open_github":
      window.open("https://github.com/yutat23/Switchbotter" + (args.page === "newIssue" ? "/issues/new/choose" : ""), "_blank", "noopener");
      return;
    case "get_devices":
      if (params.has("catalog-error")) throw { code: "network", detail: "Demo" };
      return devices;
    case "get_device_status":
      if (offline.has(args.deviceId)) throw { code: "api", status: 161 };
      if (failWrite.delete(args.deviceId)) {
        failedWrites.add(args.deviceId);
        window.dispatchEvent(new CustomEvent("history-write-failed", { detail: args.deviceId }));
      } else if (failedWrites.delete(args.deviceId)) {
        window.dispatchEvent(new CustomEvent("history-recorded", { detail: args.deviceId }));
      }
      return demoStatus(args.deviceId);
    case "configure_history": {
      if (configError) {
        configError = false;
        throw { code: "history", detail: "Demo" };
      }
      if (typeof args.background === "boolean") saveLocal("historyBackground", args.background);
      if (args.deviceIds) saveLocal("demo:historyCount", args.deviceIds.length);
      return { background: loadLocal("historyBackground", false), count: loadLocal("demo:historyCount", 0), failed: [...failedWrites] };
    }
    case "get_history":
      return cleared ? [] : mockHistory(args.deviceId, args.since);
    case "clear_history":
      cleared = true;
      failedWrites.clear();
      return;
    case "get_scenes":
      return scenes;
    case "execute_scene": {
      const morning = args.sceneId === "sc1";
      for (const id of ["L1", "L2", "L3", "L4"]) {
        saveLocal(demoKey(id), { ...demoStatus(id), power: morning ? "on" : "off" });
      }
      saveLocal(demoKey("C1"), { ...demoStatus("C1"), slidePosition: morning ? 0 : 100 });
      return {};
    }
    case "send_command": {
      const cur = demoStatus(args.deviceId);
      if (cur) {
        const on = args.command === "turnOn";
        if (args.command === "lock" || args.command === "unlock") cur.lockState = args.command;
        else if (args.command === "setPosition") cur.slidePosition = Number(String(args.parameter).split(",").pop());
        else if (args.deviceId === "C1" && (on || args.command === "turnOff")) cur.slidePosition = on ? 0 : 100;
        else if (args.deviceId === "P2" && (on || args.command === "turnOff")) cur[`switch${args.parameter}Status`] = on ? 1 : 0;
        else if (args.command === "setMode") cur.mode = Number(args.parameter);
        else if (args.deviceId === "T1" && args.command === "turnOn") cur.mode = 1;
        else if (args.deviceId === "T1" && args.command === "turnOff") cur.mode = 2;
        else if (args.command === "turnOn") cur.power = "on";
        else if (args.command === "turnOff") cur.power = "off";
        else if (args.command === "setBrightness") {
          cur.power = "on";
          cur.brightness = Number(args.parameter);
        } else if (args.command === "setColor") {
          cur.power = "on";
          cur.color = String(args.parameter);
          cur.colorTemperature = 0;
        } else if (args.command === "setColorTemperature") {
          cur.power = "on";
          cur.colorTemperature = Number(args.parameter);
        }
        saveLocal(demoKey(args.deviceId), cur);
      }
      return {};
    }
    default:
      return {};
  }
}
