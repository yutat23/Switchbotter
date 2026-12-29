import assert from "node:assert/strict";
import { test } from "node:test";
import { loadModules, storage } from "./fixtures.mjs";

const [
  { toDeviceItem },
  { METRICS, historyIds, metricsForDevice, statsOf, segmentsOf },
  { quickViews, statusQueue },
  { loadPrefs, savePrefs },
  { moveDevice, roomLookup, roomReading, roomSensors, saveRoom, UNASSIGNED },
] = await loadModules("devices.ts", "history.ts", "home.ts", "prefs.ts", "rooms.ts");

const device = (deviceId, deviceType, enableCloudService = true) =>
  toDeviceItem({ deviceId, deviceType, deviceName: deviceId, enableCloudService });
const devices = [
  device("meter", "Meter Pro(CO2)"), device("hub", "Hub 2"), device("window", "Contact Sensor"),
  device("plug", "Plug Mini"), device("bulb", "Color Bulb"), device("off", "Hub 3", false),
];
const statuses = {
  meter: { data: { temperature: 21, humidity: 40, CO2: 560 } },
  hub: { data: { temperature: 22.3, humidity: 47, lightLevel: 14 } },
  window: { data: { openState: "open", brightness: "dim" } },
  bulb: { data: { brightness: 90 } },
  off: { data: { lightLevel: 10 } },
};
const room = (id, deviceIds, sources = {}) => ({ id, name: id, deviceIds, sources });
const living = room("living", ["meter", "window", "hub", "remote"], { temperature: "meter", humidity: "hub", light: "hub" });
const study = room("study", ["plug"]);
const t = (key) => key;
const reading = (metric, r = living, state = statuses, visible = devices) =>
  roomReading(METRICS.find((m) => m.id === metric), r, roomSensors(r.deviceIds, visible), state, t);

test("0.4.1 の設定に部屋を追加しても、お気に入り・グループ・取得対象を変えない", () => {
  storage.clear();
  storage.set("favorites", JSON.stringify(["grp:1", "meter"]));
  storage.set("groups", JSON.stringify([{ id: "grp:1", name: "Power", deviceIds: ["plug", "bulb"] }]));
  storage.set("hidden", JSON.stringify(["window"]));
  const before = loadPrefs();
  assert.deepEqual(before.rooms, []);
  const rooms = saveRoom([living], study, 0);
  savePrefs({ ...before, rooms });
  const after = loadPrefs();
  assert.deepEqual(after.rooms, [study, living]);
  assert.deepEqual({ ...after, rooms: [] }, before);
  assert.deepEqual(statusQueue(devices, after), statusQueue(devices, before));
  assert.deepEqual(historyIds(devices, after), ["meter", "hub"]);
});

test("所属は一意でリモコンにも対応し、移動後の元の部屋には測定元を残さない", () => {
  const both = saveRoom([living, study], room("study", ["hub", "remote", "hub"]));
  assert.deepEqual(both[0].deviceIds, ["meter", "window"]);
  assert.deepEqual(both[0].sources, { temperature: "meter" });
  assert.deepEqual(both[1].deviceIds, ["hub", "remote"]);
  assert.equal(roomLookup(both).get("remote").id, "study");
  assert.equal(reading("light", both[0]).text, "st.dim");
  const back = moveDevice(both, "hub", "living");
  assert.equal(reading("light", back[0]).text, "14/20");
  const unassigned = moveDevice(back, "remote", UNASSIGNED);
  assert.equal(roomLookup(unassigned).has("remote"), false);
  assert.equal(roomLookup(unassigned.filter((r) => r.id !== "living")).size, 0);
  assert.deepEqual(living.deviceIds, ["meter", "window", "hub", "remote"]);
});

test("温度・湿度・CO₂・明るさを別々の機器の履歴に結びつける", () => {
  const values = METRICS.map(({ id }) => {
    const { text, historyId } = reading(id);
    return [text, historyId];
  });
  assert.deepEqual(values, [["21℃", "meter"], ["47%", "hub"], ["560 ppm", "meter"], ["14/20", "hub"]]);
  assert.deepEqual([...quickViews(roomSensors(living.deviceIds, devices), statuses, t).attention], ["window"]);
});

test("非表示・クラウド無効・取得エラー時に以前の値を表示しない", () => {
  const hidden = devices.filter((d) => d.deviceId !== "hub");
  assert.equal(reading("humidity", living, statuses, hidden).text, "40%");
  assert.equal(reading("light", living, statuses, hidden).historyId, undefined);
  const failed = { ...statuses, hub: { ...statuses.hub, error: "offline" } };
  assert.equal(reading("humidity", living, failed).text, "home.unavailable");
  assert.equal(reading("light", living, failed).failed, true);
  assert.equal(reading("light", living, {}).text, "…");
  assert.equal(reading("light", room("empty", ["off", "bulb", "remote"])).text, "—");
  assert.equal(reading("co2", room("empty", [])).text, "—");
});

test("明るさはハブごとの段階を使い、照明と二値センサーを数値扱いしない", () => {
  for (const [model, max] of [["Hub 2", 20], ["Hub 3", 10], ["Hub 4", 10]]) {
    const d = device("h", model);
    const r = room("r", ["h"]);
    assert.equal(reading("light", r, { h: { data: { lightLevel: max } } }, [d]).text, `${max}/${max}`);
    assert.equal(reading("light", r, { h: { data: { lightLevel: max + 1 } } }, [d]).text, "—");
    assert.equal(metricsForDevice(d).find((m) => m.id === "light").ticks.at(-1), max);
  }
  const binary = reading("light", room("r", ["hub", "window"], { light: "window" }));
  assert.equal(binary.text, "st.dim");
  assert.equal(binary.historyId, undefined);
  assert.equal(reading("light", room("r", ["bulb"])).text, "—");
});

test("明るさのない旧形式の行を平均値と折れ線に含めない", () => {
  const samples = [[0, 20, 50, null, null], [600, 21, 48, null, 3], [1200, 22, 45, null, 6]];
  assert.deepEqual(statsOf(samples, 4), { min: 3, max: 6, avg: 4.5 });
  assert.deepEqual(segmentsOf(samples, 4), [[[600, 3], [1200, 6]]]);
  assert.equal(statsOf(samples.slice(0, 1), 4), null);
  assert.equal(statsOf(samples, 1).avg, 21);
});
