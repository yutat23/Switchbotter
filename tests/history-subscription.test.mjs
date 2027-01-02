import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { setImmediate as flush } from "node:timers/promises";
import { loadModules } from "./fixtures.mjs";

const [{ api }, { subscribeHistory, historyRecorded }] = await loadModules("api.ts", "useHistory.ts");

beforeEach(() => {
  globalThis.document = Object.assign(new EventTarget(), { hidden: false });
});
after(() => { delete globalThis.document; });

const reading = (value) => [[Math.floor(Date.now() / 1000), value, 50, null, null]];

test("同一機器・期間の複数のグラフは1回だけ読み、追記時は対象の機器だけを更新する", async (t) => {
  const requests = [];
  t.mock.method(api, "getHistory", async (id) => {
    requests.push(id);
    return reading(requests.length);
  });
  const a = [], b = [];
  const stopA = subscribeHistory("A", "Meter", 1, (s) => a.push(s));
  const stopB = subscribeHistory("A", "Meter", 1, (s) => b.push(s));
  const stopWeek = subscribeHistory("A", "Meter", 7, () => {});
  const stopOther = subscribeHistory("B", "Meter", 1, () => {});
  t.after(() => { stopA(); stopB(); stopWeek(); stopOther(); });
  await flush();
  assert.deepEqual(requests, ["A", "A", "B"]);
  assert.equal(a.at(-1).data, b.at(-1).data);
  const late = [];
  const stopLate = subscribeHistory("A", "Meter", 1, (s) => late.push(s));
  t.after(stopLate);
  assert.equal(late.at(-1).data, a.at(-1).data);
  assert.equal(requests.length, 3);
  historyRecorded("A");
  await flush();
  assert.deepEqual(requests, ["A", "A", "B", "A", "A"]);
  assert.equal(a.at(-1).data.samples[0][1], 4);
  stopA();
  stopB();
  stopWeek();
  stopLate();
  historyRecorded("A");
  assert.equal(requests.length, 5);
  const reopened = [];
  const stop = subscribeHistory("A", "Meter", 1, (s) => reopened.push(s));
  t.after(stop);
  assert.equal(reopened[0].data, null);
  await flush();
  assert.equal(reopened.at(-1).data.samples[0][1], 6);
});

test("非表示・全消去・閉じる前に始まった遅い応答でグラフを戻さない", async (t) => {
  const pending = [];
  t.mock.method(api, "getHistory", () => new Promise((resolve) => pending.push(resolve)));
  const values = [];
  const close = subscribeHistory("A", "Meter", 90, (s) => values.push(s));
  t.after(close);
  document.hidden = true;
  document.dispatchEvent(new Event("visibilitychange"));
  historyRecorded("A");
  assert.equal(pending.length, 1);
  pending[0](reading(10));
  await flush();
  assert.equal(values.at(-1).data, null);
  document.hidden = false;
  document.dispatchEvent(new Event("visibilitychange"));
  assert.equal(pending.length, 2);
  historyRecorded("A");
  pending[2](reading(30));
  pending[1](reading(20));
  await flush();
  assert.equal(values.at(-1).data.samples[0][1], 30);
  historyRecorded("A");
  window.dispatchEvent(new Event("history-cleared"));
  pending[3](reading(40));
  await flush();
  assert.deepEqual(values.at(-1).data.samples, []);
  historyRecorded("A");
  close();
  pending[4](reading(50));
  document.dispatchEvent(new Event("visibilitychange"));
  historyRecorded("A");
  await flush();
  assert.equal(pending.length, 5);
  assert.deepEqual(values.at(-1).data.samples, []);
});

test("履歴の取得に失敗しても再試行で回復し、失敗を保存し続けない", async (t) => {
  let fail = true;
  t.mock.method(api, "getHistory", async () => {
    if (fail) throw { code: "history" };
    return reading(22);
  });
  const values = [];
  const close = subscribeHistory("A", "Meter", 1, (s) => values.push(s));
  t.after(close);
  await flush();
  assert.equal(values.at(-1).error.code, "history");
  fail = false;
  const closeAgain = subscribeHistory("A", "Meter", 1, () => {});
  t.after(closeAgain);
  await flush();
  assert.equal(values.at(-1).error, null);
  assert.equal(values.at(-1).data.samples[0][1], 22);
});

test("多数の機器の比較でも同時に読み込むのは3台まで。待機中に閉じた機器は読み込まない", async (t) => {
  const calls = [];
  const resolvers = [];
  t.mock.method(api, "getHistory", (id) => new Promise((resolve) => {
    calls.push(id);
    resolvers.push(resolve);
  }));
  const close = ["A", "B", "C", "D", "E"].map((id) => subscribeHistory(id, "Meter", 30, () => {}));
  t.after(() => close.forEach((f) => f()));
  close[3]();
  assert.deepEqual(calls, ["A", "B", "C"]);
  resolvers.shift()(reading(1));
  await flush();
  assert.deepEqual(calls, ["A", "B", "C", "E"]);
  resolvers.forEach((resolve) => resolve(reading(2)));
  await flush();
});
