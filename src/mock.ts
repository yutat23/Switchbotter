// ブラウザ（Tauri 外）で開いたときに使うデモ用データ。UI 開発・確認とスクリーンショット用。
// デバイス名はブラウザの言語が日本語なら日本語、それ以外は英語にする。

const ja = navigator.language.toLowerCase().startsWith("ja");
const name = (jaName: string, enName: string) => (ja ? jaName : enName);

const devices = {
  deviceList: [
    { deviceId: "L1", deviceName: name("リビング照明", "Living Room Light"), deviceType: "Ceiling Light", enableCloudService: true },
    { deviceId: "L2", deviceName: name("テープライト", "LED Strip"), deviceType: "Strip Light", enableCloudService: true },
    { deviceId: "P1", deviceName: name("電気ケトル", "Kettle"), deviceType: "Plug Mini (JP)", enableCloudService: true },
    { deviceId: "B1", deviceName: name("給湯器スイッチ", "Water Heater"), deviceType: "Bot", enableCloudService: true },
    { deviceId: "C1", deviceName: name("寝室カーテン", "Bedroom Curtain"), deviceType: "Curtain3", enableCloudService: true },
    { deviceId: "K1", deviceName: name("玄関", "Front Door"), deviceType: "Smart Lock Pro", enableCloudService: true },
    { deviceId: "M1", deviceName: name("リビング", "Living Room"), deviceType: "Meter Pro(CO2)", enableCloudService: true },
    { deviceId: "M2", deviceName: name("寝室", "Bedroom"), deviceType: "MeterPlus", enableCloudService: true },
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
  L1: { power: "on", brightness: 80 },
  L2: { power: "off", brightness: 40 },
  P1: { power: "on", weight: 1240, voltage: 100 },
  B1: { power: "off", deviceMode: "pressMode", battery: 88 },
  C1: { slidePosition: 30, moving: false, battery: 64 },
  K1: { lockState: "locked", doorState: "closed", battery: 15 },
  M1: { temperature: 23.4, humidity: 48, CO2: 612, battery: 100 },
  M2: { temperature: 21, humidity: 55, battery: 72 },
  S1: { openState: "close", brightness: "bright", battery: 90 },
  H1: { temperature: 23.1, humidity: 47 },
};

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
  // スクリーンショット用（?shot）：ヒントを隠し、エアコンを運転中にしておく
  if (new URLSearchParams(location.search).has("shot")) {
    localStorage.setItem("hintDismissed", "true");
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
    case "get_scenes":
      return scenes;
    default:
      return {};
  }
}
