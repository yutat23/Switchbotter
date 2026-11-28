// ブラウザ（Tauri 外）で開いたときに使うデモ用データ。UI 開発・確認用。

const devices = {
  deviceList: [
    { deviceId: "L1", deviceName: "リビング照明", deviceType: "Ceiling Light", enableCloudService: true },
    { deviceId: "L2", deviceName: "テープライト", deviceType: "Strip Light", enableCloudService: true },
    { deviceId: "P1", deviceName: "電気ケトル", deviceType: "Plug Mini (JP)", enableCloudService: true },
    { deviceId: "B1", deviceName: "給湯器スイッチ", deviceType: "Bot", enableCloudService: true },
    { deviceId: "C1", deviceName: "寝室カーテン", deviceType: "Curtain3", enableCloudService: true },
    { deviceId: "K1", deviceName: "玄関", deviceType: "Smart Lock Pro", enableCloudService: true },
    { deviceId: "M1", deviceName: "リビング温湿度", deviceType: "Meter Pro(CO2)", enableCloudService: true },
    { deviceId: "M2", deviceName: "寝室", deviceType: "MeterPlus", enableCloudService: true },
    { deviceId: "S1", deviceName: "窓センサー", deviceType: "Contact Sensor", enableCloudService: true },
    { deviceId: "H1", deviceName: "ハブ2", deviceType: "Hub 2", enableCloudService: true },
    { deviceId: "H2", deviceName: "ハブミニ", deviceType: "Hub Mini", enableCloudService: false },
  ],
  infraredRemoteList: [
    { deviceId: "I1", deviceName: "リビングエアコン", remoteType: "Air Conditioner" },
    { deviceId: "I2", deviceName: "テレビ", remoteType: "TV" },
    { deviceId: "I3", deviceName: "扇風機", remoteType: "DIY Fan" },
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
  { sceneId: "sc1", sceneName: "おはよう" },
  { sceneId: "sc2", sceneName: "おやすみ" },
  { sceneId: "sc3", sceneName: "外出" },
];

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

// デモ用：お気に入りが未設定なら初期値を入れておく
try {
  if (localStorage.getItem("favorites") == null) {
    localStorage.setItem("favorites", JSON.stringify(["L1", "P1", "K1", "C1", "M1", "I1"]));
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
