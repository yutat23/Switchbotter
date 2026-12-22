// ブラウザ（Tauri 外）で開いたときに使うデモ用データ。UI 開発・確認とスクリーンショット用。
// デバイス名はブラウザの言語が日本語なら日本語、それ以外は英語にする。

const ja = navigator.language.toLowerCase().startsWith("ja");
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
  K1: { lockState: "locked", doorState: "closed", battery: 15 },
  M1: { temperature: 23.4, humidity: 48, CO2: 612, battery: 100 },
  M2: { temperature: 21, humidity: 55, battery: 72 },
  T1: { temperature: 20.5, mode: 1, battery: 85 },
  S1: { openState: "close", brightness: "bright", battery: 90 },
  H1: { temperature: 23.1, humidity: 47 },
};

/** デモ用の履歴。1日の温度変化をまねた値を10分ごとに作り、途中に記録の途切れを入れる */
function mockHistory(id: string, since: number) {
  const cur = statuses[id] ?? {};
  const now = Math.floor(Date.now() / 1000);
  const out: (number | null)[][] = [];
  for (let at = now - (now % 600); at >= since; at -= 600) {
    const hoursAgo = (now - at) / 3600;
    if (hoursAgo > 9 && hoursAgo < 12) continue;
    const wave = Math.sin((at / 86400) * 2 * Math.PI) + 0.3 * Math.sin(at / 5000) + 0.4 * Math.sin(at / 200000);
    const value = (key: string, size: number, digits: number) =>
      typeof cur[key] === "number" ? Number(((cur[key] as number) + wave * size).toFixed(digits)) : null;
    out.unshift([at, value("temperature", 1.8, 1), value("humidity", -6, 0), value("CO2", 160, 0)]);
  }
  return out;
}

const scenes = [
  { sceneId: "sc1", sceneName: name("おはよう", "Good Morning") },
  { sceneId: "sc2", sceneName: name("おやすみ", "Good Night") },
  { sceneId: "sc3", sceneName: name("外出", "Away") },
];

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

try {
  // デモ用：お気に入りが未設定なら初期値を入れておく
  if (localStorage.getItem("favorites") == null) {
    localStorage.setItem("favorites", JSON.stringify(["L1", "P1", "K1", "C1", "M1", "I1"]));
  }
  // スクリーンショット用（?shot）：エアコンを運転中にしておく
  if (new URLSearchParams(location.search).has("shot")) {
    localStorage.setItem("ir:I1:ac", JSON.stringify({ on: true, temp: 26, mode: 2, fan: 1 }));
    // ヘッドレスブラウザは狭いウィンドウを作れないため、パネルは実寸に固定して撮る
    if (location.hash === "#tray") document.body.style.cssText += "width:340px;height:520px;";
  }
} catch {
  /* 無視 */
}

export async function mockInvoke(cmd: string, args: Record<string, any> = {}): Promise<any> {
  await wait(200);
  switch (cmd) {
    case "has_credentials":
      return true;
    case "is_vibrancy_enabled":
    case "get_autostart":
      return false;
    case "get_devices":
      return devices;
    case "get_device_status":
      return statuses[args.deviceId] ?? {};
    case "get_history":
      return mockHistory(args.deviceId, args.since);
    case "get_scenes":
      return scenes;
    case "send_command": {
      const cur = statuses[args.deviceId];
      if (cur) {
        if (args.command === "setMode") cur.mode = Number(args.parameter);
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
      }
      return {};
    }
    default:
      return {};
  }
}
