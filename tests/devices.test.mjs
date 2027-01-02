import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { loadModules, storage } from "./fixtures.mjs";

const [
  { parseStatus, parseDeviceList, parseScenes, loadLocal, loadChoice },
  { toDeviceItem, summarize, isPowerOn, relayCommand, plugWatts, hasKnownState, parseRgb, powerPatch, meterSummary },
  { quickViews, homeSections, statusQueue, makeMatcher, nameKey },
  { loadPrefs, applyReorder, moveItem },
  { roomReading, roomSensors },
  { METRICS, historyIds, metricsForDevice },
  { LANGS, makeT },
] = await loadModules("api.ts", "devices.ts", "home.ts", "prefs.ts", "rooms.ts", "history.ts", "i18n/index.tsx");
const item = (deviceType, deviceId = "x") => toDeviceItem({ deviceId, deviceType, deviceName: deviceId });
const tr = (k) => k;

beforeEach(() => storage.clear());

test("要確認の理由が重なる機器は1台と数え、古い状態と未確認の施錠を区別する", () => {
  const targets = [
    item("Contact Sensor", "window"), item("Smart Lock Pro", "checking"), item("Smart Lock Pro", "mismatch"),
    item("Plug Mini (JP)", "offline"), item("Meter", "normal"), item("Meter", "empty"),
  ];
  const views = quickViews(targets, {
    window: { data: { openState: "open", battery: 20 } },
    checking: { confirming: true },
    mismatch: { data: { lockState: "locked" }, lockMismatch: true },
    offline: { data: { battery: 1, power: "on" }, error: { code: "network" } },
    normal: { data: { temperature: 24, battery: 21 } },
    empty: { data: { temperature: 21, battery: 0 } },
  }, tr);
  assert.deepEqual([...views.attention], ["window", "checking", "mismatch", "offline", "empty"]);
  assert.deepEqual([...views.warning], ["window", "checking", "mismatch"]);
  assert.deepEqual([...views.battery], ["window", "empty"]);
  assert.deepEqual([...views.failed], ["offline"]);
  assert.equal(views.powered.size, 0);
});

test("並べ替えは元の配列を変更せず、前後への移動・範囲外・同じ位置を扱える", () => {
  const ids = Object.freeze(["A", "B", "C", "D"]);
  assert.deepEqual(moveItem(ids, 0, 2), ["B", "C", "A", "D"]);
  assert.deepEqual(moveItem(ids, 3, 1), ["A", "D", "B", "C"]);
  for (const [from, to] of [[2, 2], [-1, 0], [0, -1], [4, 2], [1, 4]]) {
    assert.equal(moveItem(ids, from, to), ids);
  }
});

test("複数の検索語を部屋・機種・機器名にまたがって照合する", () => {
  const fields = ["リビング", "デスク電球 Ｅ２６", "Color Bulb", "照明"];
  for (const term of ["", "　", "りびんぐ 照明", "e26　ﾃﾞｽｸ", "BULB Ｅ２６", "  ﾘﾋﾞﾝｸﾞ 電球  "]) {
    assert.ok(makeMatcher(term)(...fields));
  }
  assert.equal(makeMatcher("寝室 照明")(...fields), false);
  assert.equal(nameKey(" ROOM １ "), nameKey("Room 1"));
});

test("不正なリモコン保存値でコマンドを組み立てない", async () => {
  const [{ parseAc, parseTarget }, { DEFAULT_AC, acParam }] = await loadModules("useRemoteState.ts", "devices.ts");
  const ac = { temp: 23, fan: 3, mode: 2, on: true };
  for (const invalid of [null, {}, { ...ac, temp: 50 }, { ...ac, on: 1 }, { ...ac, mode: "3" }, { ...ac, fan: 0 }]) {
    assert.deepEqual(parseAc(invalid), DEFAULT_AC);
  }
  assert.equal(acParam(parseAc(ac)), "23,2,3,on");
  for (const value of ["20", [], false, NaN, 3, 20.5, 36]) assert.equal(parseTarget(value), null);
  assert.equal(parseTarget(23), 23);
});

test("機器の表記の違いを吸収し、不明な状態を施錠や正常として扱わない", () => {
  const lock = item("Smart Lock Pro");
  for (const state of ["lock", "locked", "unlocked", "unlock", "jammed", "latchBoltLocked", "unknown"]) {
    const s = parseStatus("x", { lockState: state });
    const summary = summarize(lock, s, tr);
    const locked = ["lock", "locked"].includes(state);
    assert.equal(summary.on, locked);
    assert.equal(!!summary.warn, !locked);
  }
  assert.ok(summarize(lock, { lockState: "locked", doorState: "open" }, tr).warn);
  assert.equal(hasKnownState(item("Water Detector"), {}), false);
  assert.equal(hasKnownState(item("Contact Sensor"), { openState: "unknown" }), false);
  assert.equal(summarize(item("Motion Sensor"), { moveDetected: true }, tr).warn, false);
  assert.equal(summarize(item("Water Detector"), { status: 1 }, tr).warn, true);
});

test("2回路のリレーは片方だけでも電源オン。操作は指定した回路だけを変更する", () => {
  const relay = item("Relay Switch 2PM");
  const s = { switch1Status: 0, switch2Status: 1, switch1Power: 0, switch2Power: 6.2 };
  assert.ok(isPowerOn(relay, s));
  assert.equal(plugWatts(s), 6.2);
  assert.equal(summarize(relay, s, tr).toggleable, false);
  assert.deepEqual([...quickViews([relay], { x: { data: s } }, tr).powered], ["x"]);
  assert.deepEqual(relayCommand(2, false), { command: "turnOff", parameter: "2", patch: { switch2Status: 0 } });
  assert.deepEqual(relayCommand(1, true), { command: "turnOn", parameter: "1", patch: { switch1Status: 1 } });
  assert.equal(hasKnownState(relay, { switch1Status: 0 }), false);
});

test("人感センサーの在室と明るさを判別し、温湿度の測定元にしない", () => {
  const d = item("Presence Sensor");
  const data = { detected: true, lightLevel: 18 };
  const devices = [d, item("Home Climate Panel", "P")];
  assert.equal(devices[1].category, "climate");
  assert.equal(devices[1].kind, "meter");
  assert.equal(hasKnownState(devices[1], { brightness: 55 }), true);
  const room = { id: "r", name: "r", deviceIds: ["x", "P"], sources: {} };
  const statuses = { x: { data }, P: { data: { temperature: 22, humidity: 45, brightness: 85 } } };
  const reading = (col) => roomReading(METRICS[col], room, roomSensors(room.deviceIds, devices), statuses, tr);
  assert.equal(d.kind, "sensor");
  assert.equal(summarize(d, data, tr).warn, false);
  assert.equal(reading(0).text, "22℃");
  assert.equal(reading(3).text, "18/20");
  assert.equal(reading(3).historyId, "x");
  room.sources.light = "P";
  assert.equal(reading(3).text, "85/100");
  assert.equal(metricsForDevice(devices[1])[3].unit, "/100");
  assert.deepEqual(historyIds(devices, loadPrefs()), ["x", "P"]);
});

test("不完全なAPI応答や別の機器の応答を拒否する", () => {
  assert.equal(parseDeviceList({}), null);
  assert.equal(parseDeviceList({ deviceList: [{ id: 1 }] }), null);
  assert.equal(parseDeviceList({ deviceList: [item("Plug"), item("Plug")] }), null);
  assert.equal(parseDeviceList({ deviceList: [{ ...item("Plug"), enableCloudService: "false" }] }), null);
  assert.deepEqual(parseDeviceList({ deviceList: [] }), { deviceList: [], infraredRemoteList: [] });
  assert.equal(parseScenes([{}]), null);
  for (const v of [null, [], {}, { deviceId: "z", power: "on" }]) {
    assert.throws(() => parseStatus("x", v), { code: "invalidResponse" });
  }
  assert.throws(() => parseStatus("x", { onlineStatus: "offline", power: "on" }), { code: "api", status: 161 });
  assert.deepEqual(parseStatus("x", { power: "ON" }), { power: "on" });
  assert.equal(parseRgb("1::2"), null);
});

test("異常な測定値は項目ごとに除外し、明暗センサーの文字列は保持する", () => {
  const panel = item("Home Climate Panel");
  const s = parseStatus("x", { temperature: 0, humidity: 101, CO2: -1, brightness: 95, battery: 255 });
  assert.deepEqual(s, { temperature: 0, brightness: 95 });
  assert.equal(meterSummary(panel, s, tr), "0℃ · hist.light 95/100");
  assert.equal(meterSummary(panel, s, tr, false), "hist.light 95/100");
  assert.equal(hasKnownState(panel, parseStatus("x", { temperature: NaN, humidity: "15", brightness: 120 })), false);
  assert.deepEqual(parseStatus("x", { brightness: "dim", battery: 0 }), { brightness: "dim", battery: 0 });
});

test("リレーの状態判定と更新は同じフィールドを参照する", () => {
  const relay = item("Relay Switch 1PM");
  const s = { power: "on", switchStatus: 1 };
  assert.equal(isPowerOn(relay, { ...s, ...powerPatch(relay, s, false) }), false);
  assert.equal(hasKnownState(relay, { power: "off", switchStatus: 8 }), false);
});

test("壊れた設定を項目単位で復旧し、別の機器やグループの順序を維持する", () => {
  const save = (k, v) => storage.set(k, JSON.stringify(v));
  save("lang", "fr-FR");
  save("refreshMinutes", -10);
  save("favorites", ["A", "A", null, "C", "__proto__"]);
  save("groups", [null, { id: "g", name: "g", deviceIds: ["A", 2, "A"] }]);
  save("hidden", { A: false });
  save("rooms", [
    { id: "r", name: "r", deviceIds: ["A", "A"], sources: { light: "B" } },
    { id: "s", name: "s", deviceIds: ["B", "A"] },
  ]);
  assert.equal(loadChoice("lang", ["system", "fr"], "system"), "system");
  assert.equal(loadChoice("refreshMinutes", [0, 5], 5), 5);
  assert.deepEqual(loadLocal("hidden", []), []);
  const p = loadPrefs();
  assert.deepEqual(p.favorites, ["A", "C"]);
  assert.deepEqual(p.groups[0].deviceIds, ["A"]);
  assert.deepEqual(p.rooms.map((r) => r.deviceIds), [["A"], ["B"]]);
  assert.deepEqual(p.rooms.map((r) => r.sources), [{}, {}]);
  assert.deepEqual(applyReorder(["A", "B", "B"], ["A", "B", "C"], ["C", "A"]), ["C", "B", "A"]);
});

test("設定の保存に失敗しても最新値で再試行でき、古いキャッシュを復活させない", async (t) => {
  const [{ loadLocal: read, saveLocal, retrySettings }] = await loadModules("storage.ts");
  const set = localStorage.setItem;
  t.after(() => { localStorage.setItem = set; });
  localStorage.setItem = () => { throw new Error("full"); };
  assert.equal(saveLocal("lang", "ja"), false);
  assert.equal(saveLocal("lang", "fr"), false);
  assert.equal(saveLocal("theme", "light"), false);
  assert.equal(saveLocal("cache:list", { devices: [] }), false);
  assert.equal(retrySettings(), false);
  assert.equal(read("lang", "system"), "fr");
  localStorage.setItem = set;
  assert.ok(retrySettings());
  assert.equal(storage.get("lang"), '"fr"');
  assert.equal(storage.get("theme"), '"light"');
  assert.equal(storage.has("cache:list"), false);
});

test("ホームでお気に入りを重複させず、非表示を取得対象から外す", () => {
  const sections = homeSections(["S"], ["A"], [{ view: "switch", ids: ["A", "B"] }]);
  assert.deepEqual(sections.map((s) => s.ids), [["S"], ["A"], ["B"]]);
  const p = { ...loadPrefs(), hidden: ["A"], favorites: ["g"], groups: [{ id: "g", deviceIds: ["A", "C"] }] };
  const devices = ["A", "B", "C"].map((id) => item("Plug", id));
  assert.deepEqual(statusQueue(devices, p), ["C", "B"]);
});

test("7言語で変数を含むメッセージを表示できる", async () => {
  const dictionaries = await loadModules(...LANGS.map(({ code }) => "i18n/" + code + ".ts"));
  for (const { default: dict } of dictionaries) {
    const message = makeT(dict)("grp.failed", { n: 2, total: 7, detail: "Test" });
    assert.match(message, /Test/);
    assert.match(message, /2/);
    assert.match(message, /7/);
    assert.doesNotMatch(message, /[{}]/);
  }
});
