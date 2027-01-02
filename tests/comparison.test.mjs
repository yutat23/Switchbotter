import assert from "node:assert/strict";
import { test } from "node:test";
import { loadModules, storage } from "./fixtures.mjs";

const [
  { comparisonMetrics, comparisonRows, readingNear, stepTime },
  { toDeviceItem },
  { DAY, GAP, METRICS },
  { CACHE, cacheCatalog, clearDeviceCache, historyCatalog, readCatalog },
] = await loadModules("comparison.ts", "devices.ts", "history.ts", "prefs.ts");

const sensor = (deviceId, deviceType = "Meter") => toDeviceItem({ deviceId, deviceType, deviceName: deviceId });
const snapshot = (now, samples, range = 1) => ({ data: { now, samples, range }, error: null });

test("古い機器一覧を利用できるのは端末内の履歴だけ。破損・未来の時刻・解除後は利用しない", () => {
  const now = 1_800_000_000_000;
  const device = sensor("1");
  for (const list of [null, {}, { deviceList: [{ deviceId: "1" }] }, { deviceList: [device, device] }]) {
    cacheCatalog(CACHE.list, list, now);
    assert.deepEqual(historyCatalog(now), []);
  }
  cacheCatalog(CACHE.list, { deviceList: [device], infraredRemoteList: [] }, now);
  assert.deepEqual(historyCatalog(now - 1), []);
  assert.equal(readCatalog(CACHE.list, now + DAY * 1000), null);
  assert.deepEqual(historyCatalog(now + DAY * 1000), [device]);
  clearDeviceCache();
  assert.deepEqual(historyCatalog(now), []);
  assert.equal(storage.size, 0);
});

test("比較の明るさは測定範囲を混ぜない。温湿度のない機器も選択できる", () => {
  const devices = [sensor("A", "Hub 2"), sensor("B", "Home Climate Panel"), sensor("C", "Hub 3"),
    sensor("D", "Presence Sensor")];
  const options = comparisonMetrics(devices);
  assert.deepEqual(options.map((m) => m.unit), ["℃", "%", "/10", "/20", "/100"]);
  assert.deepEqual(comparisonMetrics([devices[3]]).map((m) => m.unit), ["/20"]);
  const readings = new Map(devices.map((d) => [d.deviceId, snapshot(1000, [[1, null, null, null, 8]])]));
  const result = comparisonRows(devices, readings, options[3], 1);
  assert.deepEqual(result.rows.map(({ stats }) => stats?.avg), [8, undefined, undefined, 8]);
});

test("比較の集計は同じ期間の有効値だけを使い、別の機器が失敗しても残る", () => {
  const devices = [sensor("A"), sensor("B", "Meter Pro(CO2)"), sensor("C"), sensor("D")];
  const readings = new Map([
    ["A", snapshot(DAY, [[0, 99], [1, 0], [600, 24], [1200, null], [1800, 18]])],
    ["B", snapshot(DAY + 1, [[100, 19], [500, 20], [DAY + 2, 31]])],
    ["C", { data: null, error: { code: "history" } }],
    ["D", snapshot(DAY * 7, [[300, 42]], 7)],
  ]);
  const result = comparisonRows(devices, readings, METRICS[0], 1);
  assert.equal(result.now, DAY + 1);
  const [a, b, c, d] = result.rows;
  assert.deepEqual(a.stats, { min: 0, avg: 14, max: 24 });
  assert.deepEqual(a.latest, [1800, 18]);
  assert.equal(b.stats.avg, 19.5);
  assert.equal(c.error.code, "history");
  assert.equal(d.stats, null);
});

test("複数台のカーソル移動は時刻順で、同じ時刻は1回だけ。欠測の中央には値を出さない", () => {
  const series = [{ samples: [[1, 5], [601, 3], [601, 4], [7201, 10]] }, { samples: [[301, 9], [601, 4]] }];
  assert.equal(stepTime(series, null, "ArrowRight"), 1);
  assert.equal(stepTime(series, 1, "ArrowRight"), 301);
  assert.equal(stepTime(series, 301, "ArrowRight"), 601);
  assert.equal(stepTime(series, 601, "ArrowRight"), 7201);
  assert.equal(stepTime(series, 7201, "ArrowRight"), 7201);
  assert.equal(stepTime(series, 601, "ArrowLeft"), 301);
  assert.equal(stepTime(series, null, "ArrowLeft"), 7201);
  assert.equal(stepTime(series, 1000, "Home"), 1);
  assert.equal(stepTime(series, 1000, "End"), 7201);
  assert.deepEqual(readingNear(series[0].samples, 1, 1), [1, 5]);
  assert.equal(readingNear(series[0].samples, 1, 601 + GAP / 2 + 1), undefined);
  assert.equal(readingNear([], 1, 0), undefined);
});
