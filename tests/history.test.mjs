import assert from "node:assert/strict";
import { test } from "node:test";
import { loadModules } from "./fixtures.mjs";

const [{ DAY, HISTORY_RANGES, bucketsOf, historyCsv, historyPath, historySamples, nearestIndex,
  segmentsOf, statsOf, xTicks, yTicks }, { toDeviceItem }] = await loadModules("history.ts", "devices.ts");

const hub = toDeviceItem({ deviceId: "A", deviceType: "Hub 3", deviceName: "=42" });
const series = [
  [1, -1.5, 45, null, null],
  [601, 0, 42, null, 1],
  [1201, 1.5, null, null, 10],
  [6001, 0, 43, null, 8],
];

test("古い4列データ、壊れた数値、時計が未来の記録を混ぜても集計は正常", () => {
  const rows = historySamples([
    [0, -20, 1, 800, null],
    [1, 20, 50, null],
    [2, Infinity, 101, -5, 11],
    [3, 21, 40, 450, 5.5],
    [4, 22, null, null, 10],
    [5, -9, 40, 200, 1],
  ], hub, 1, 4);
  assert.deepEqual(rows, [[1, 20, 50, null, null], [3, 21, 40, 450, null], [4, 22, null, null, 10]]);
  assert.deepEqual(statsOf(rows, 1), { min: 20, avg: 21, max: 22 });
  assert.deepEqual(statsOf(rows, 4), { min: 10, avg: 10, max: 10 });
  assert.equal(statsOf([[1, 2, null, null]], 4), null);
});

test("CSVはUTCの日時と数値だけで、欠測は空欄、名前は含めない", () => {
  const csv = historyCsv(series, hub);
  const lines = csv.split("\r\n");
  assert.equal(lines[0], "timestamp_utc,temperature_c,humidity_pct,co2_ppm,light_level,light_max");
  assert.equal(lines[1], "1970-01-01T00:00:01.000Z,-1.5,45,,,");
  assert.equal(lines[2], "1970-01-01T00:10:01.000Z,0,42,,1,10");
  assert.equal(lines.at(-1), "");
  assert.doesNotMatch(csv, /=42|null|undefined|NaN/);
});

test("横軸の両端、欠測、同距離で最寄りの有効な記録を選択する", () => {
  assert.equal(nearestIndex(series, 1, 301), 0);
  assert.equal(nearestIndex(series, 4, 0), 1);
  assert.equal(nearestIndex(series, 4, 80_000), 3);
  assert.equal(nearestIndex(series, 3, 601), null);
  assert.equal(nearestIndex([], 1, 0), null);
  assert.equal(nearestIndex(series, 2, 1201), 1);
});

test("同一ピクセル内の極値を残し、欠測区間を線や塗りでつながない", () => {
  const points = Array.from({ length: 100 }, (_, i) => [i * 600, i === 30 ? 12 : i === 80 ? -12 : 0, null, null, null]);
  const path = historyPath(points, 1, () => 1, (v) => v, 15);
  assert.match(path.line, / 12\.0L.* -12\.0L/);
  assert.ok(path.line.length < 100);
  const { line, fill } = historyPath(series, 1, (at) => at, (v) => v, 10);
  assert.equal(segmentsOf(series, 1).length, 2);
  assert.equal(line.match(/M/g).length, 2);
  assert.match(line, /h0$/);
  assert.equal(fill.match(/Z/g).length, 1);
});

test("同じピクセルで欠測をまたいでも各区間の両端と極値を時刻順に1回だけ描く", () => {
  const rows = [
    [0, 2], [0, 1], [600, null], [1200, 9], [1800, 6], [2400, 4],
    [6000, 5], [6600, 8], [7200, NaN], [7800, 0], [8400, 5], [13000, 3],
  ];
  const path = historyPath(rows, 1, () => 4, (v) => v, 10);
  const first = "M4.0 2.0L4.0 1.0L4.0 9.0L4.0 4.0";
  const second = "M4.0 5.0L4.0 8.0L4.0 0.0L4.0 5.0";
  assert.equal(path.line, first + second + "M4.0 3.0h0");
  assert.equal(path.fill, first + "V10H4.0Z" + second + "V10H4.0Z");
  assert.deepEqual(historyPath(rows, 2, () => 0, (v) => v, 0), { line: "", fill: "" });
});

test("90日分の全測定値は集計に残し、描画する点は横幅あたり4点までに収める", () => {
  const count = 90 * 144;
  const rows = Array.from({ length: count }, (_, i) => Object.freeze([i * 600, i % 15, null, null, null]));
  const plot = historyPath(rows, 1, (at) => at / (count * 600) * 570, (v) => v, 20);
  assert.ok(plot.line.match(/[ML]/g).length <= 4 * 570);
  assert.deepEqual(statsOf(rows, 1), { min: 0, avg: 7, max: 14 });
  assert.equal(rows.length, count);
});

test("90日を含む全期間で目盛りを範囲内に並べ、表の集計を新しい順にする", () => {
  const end = Date.UTC(2026, 11, 1, 7) / 1000;
  for (const range of HISTORY_RANGES) {
    const start = end - DAY * range;
    const ticks = xTicks(start, end, range);
    assert.ok(ticks.length >= 3 && ticks.length <= 9);
    assert.ok(ticks.every((t, i) => start <= t && t <= end && (i === 0 || t > ticks[i - 1])));
  }
  assert.ok(HISTORY_RANGES.includes(90));
  assert.deepEqual(yTicks({ min: 0, max: 0 }, 2), [-1, -0.5, 0, 0.5, 1]);
  const buckets = bucketsOf(series, 1);
  assert.ok(buckets.length >= 2);
  assert.ok(buckets[0].at > buckets[1].at);
  assert.equal(buckets.flatMap((b) => b.samples).length, series.length);
});
