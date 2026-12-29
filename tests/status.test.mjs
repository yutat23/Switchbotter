import assert from "node:assert/strict";
import { setImmediate as flush } from "node:timers/promises";
import { beforeEach, test } from "node:test";
import { loadModules, storage } from "./fixtures.mjs";

const [
  { StatusStore },
  { toDeviceItem },
  { CACHE, cacheCatalog, readCatalog, clearDeviceCache },
  { groupMembers, groupState, panelTargets },
] = await loadModules("status.ts", "devices.ts", "prefs.ts", "commands.ts");

function device(deviceId, deviceType = "Plug Mini", enableCloudService = true) {
  return toDeviceItem({ deviceId, deviceType, deviceName: deviceId, enableCloudService });
}

beforeEach(() => storage.clear());

test("一括保存の直前に別の画面で更新された状態や操作を上書きしない", async (t) => {
  for (const pending of [true, false]) {
    let complete;
    const store = new StatusStore((id) => id === "A"
      ? Promise.resolve({ power: "off" })
      : new Promise((resolve) => { complete = resolve; }));
    t.after(store.reset);
    store.setDevices([device("A"), device("B")]);
    storage.clear();
    const read = store.refresh(["A", "B"]);
    await flush();
    const at = store.snapshot().A.at;
    assert.equal(store.snapshot().A.data.power, "off");
    const saved = { at: at + 1, data: { power: "on" }, pending, operation: pending ? "tray" : undefined };
    // 時計を固定して、バッチの16msを待たずに保存直前の状態を再現する。
    const clock = t.mock.method(Date, "now", () => at + 2);
    storage.set(CACHE.statuses, JSON.stringify({ entries: { A: saved } }));
    complete({ power: "off" });
    await read;
    clock.mock.restore();
    const { entries } = JSON.parse(storage.get(CACHE.statuses));
    assert.equal(entries.A.pending, pending);
    assert.equal(entries.A.data.power, "on");
    assert.equal(store.snapshot().A.data.power, "on");
    assert.equal(entries.B.data.power, "off");
    store.reset();
  }
});

test("一覧とシーンのキャッシュは独立して失効し、未来の時刻や連携解除後の値を使わない", () => {
  const start = Date.now();
  cacheCatalog(CACHE.list, { deviceList: [] }, start);
  cacheCatalog(CACHE.scenes, [], start + 1000);
  assert.equal(readCatalog(CACHE.list, start - 1), null);
  assert.deepEqual(readCatalog(CACHE.list, start), { deviceList: [] });
  assert.equal(readCatalog(CACHE.list, start + 3_600_000), null);
  assert.deepEqual(readCatalog(CACHE.scenes, start + 3_600_000), []);
  clearDeviceCache();
  assert.equal(readCatalog(CACHE.scenes, start + 1000), null);
});

test("お気に入りのグループと非表示の変更に合わせてパネルの対象を更新する", () => {
  const devices = [device("a"), device("b"), device("c", "Smart Lock"), device("d", "Plug", false)];
  const prefs = { favorites: ["a", "g"], hidden: [], groups: [{ id: "g", deviceIds: ["a", "b", "c", "d"] }] };
  const store = new StatusStore();
  const targets = panelTargets(devices, prefs);
  assert.deepEqual(targets.map((d) => d.deviceId), ["a", "b"]);
  store.setDevices(targets);
  assert.equal(store.hasDevice("b"), true);
  store.setDevices(panelTargets(devices, { ...prefs, hidden: ["b"] }));
  assert.equal(store.hasDevice("b"), false);
  assert.deepEqual(panelTargets(devices, { ...prefs, favorites: [] }), []);
});

test("操作IDのない確認中のキャッシュは再取得する", () => {
  const store = new StatusStore();
  store.setDevices([device("a", "Smart Lock")]);
  storage.set(CACHE.statuses, JSON.stringify({ entries: {
    a: { at: Date.now(), data: { lockState: "locked" }, confirming: true },
  } }));
  assert.deepEqual(store.syncCache(), ["a"]);
  assert.equal(store.snapshot().a, undefined);
});

test("全体・個別の同時更新をまとめ、取得中の機器は同時に3台まで", async () => {
  let active = 0;
  let peak = 0;
  const calls = [];
  const store = new StatusStore(async (id) => {
    calls.push(id);
    peak = Math.max(++active, peak);
    await flush();
    active--;
    return { power: "on" };
  });
  const ids = Array.from({ length: 15 }, (_, i) => String(i));
  store.setDevices(ids.map((id) => device(id)));
  await Promise.all([store.refresh(ids.slice(0, 8)), store.refresh(ids.slice(5)), store.refresh(["9", "1", "9"])]);
  assert.equal(peak, 3);
  assert.deepEqual(calls, ids);
  assert.ok(ids.every((id) => store.snapshot()[id].data.power === "on"));
});

test("呼び出し制限では待機中の通信だけを止め、次の更新から再試行できる", async () => {
  const ids = Array.from({ length: 14 }, (_, i) => String(i));
  let code = "rateLimit";
  let calls = 0;
  const store = new StatusStore(async () => {
    calls++;
    throw { code };
  });
  store.setDevices(ids.map((id) => device(id)));
  await store.refresh(ids);
  assert.equal(calls, 3);
  assert.ok(ids.every((id) => store.snapshot()[id].error.code === code && !store.snapshot()[id].loading));
  code = "api";
  await store.refresh(ids);
  assert.equal(calls, 3 + ids.length);
  assert.ok(ids.every((id) => store.snapshot()[id].error.code === code));
});

test("同時に届いた状態はまとめて保存・通知し、通信の完了時には全台を参照できる", async (t) => {
  const ids = Array.from({ length: 21 }, (_, i) => String(i));
  const store = new StatusStore(async () => ({ power: "on" }));
  store.setDevices(ids.map((id) => device(id)));
  let renders = 0;
  let writes = 0;
  store.subscribe(() => renders++);
  const set = localStorage.setItem;
  t.after(() => { localStorage.setItem = set; });
  localStorage.setItem = (key, value) => {
    if (key === CACHE.statuses) writes++;
    set(key, value);
  };
  await store.refresh(ids);
  assert.equal(writes, 1);
  assert.equal(renders, 2);
  assert.equal(Object.keys(JSON.parse(storage.get(CACHE.statuses)).entries).length, ids.length);
});

test("まとめて保存する前に連携を解除してもキャッシュは復活しない", async () => {
  let finish;
  const store = new StatusStore(async (id) => id === "A" ? { power: "on" } : new Promise((r) => { finish = r; }));
  store.setDevices([device("A"), device("B")]);
  const job = store.refresh(["A", "B"]);
  await flush();
  store.reset();
  clearDeviceCache();
  finish({ power: "off" });
  await job;
  await new Promise((r) => setTimeout(r, 30));
  assert.deepEqual(store.snapshot(), {});
  assert.equal(storage.size, 0);
});

test("操作の前から取得中だった古い情報では、操作結果を上書きしない", async (t) => {
  let send;
  const store = new StatusStore(() => new Promise((resolve) => { send = resolve; }));
  t.after(store.reset);
  store.setDevices([device("A")]);
  const old = store.refresh(["A"]);
  await flush();
  store.afterCommand("A", { power: "on" });
  send({ power: "off" });
  await old;
  assert.equal(store.snapshot().A.data.power, "on");
  const fresh = store.refresh(["A"]);
  await flush();
  send({ power: "on", weight: 450 });
  await fresh;
  assert.deepEqual(store.snapshot().A.data, { power: "on", weight: 450 });
});

test("再確認中にロックを施錠済みと扱わず、実際の状態で確定する", async (t) => {
  let lockState = "unlocked";
  const store = new StatusStore(async () => ({ lockState }));
  t.after(store.reset);
  store.setDevices([device("L", "Smart Lock Pro")]);
  await store.refresh(["L"]);
  store.afterCommand("L", { lockState: "locked" });
  assert.equal(store.snapshot().L.confirming, true);
  await store.refresh(["L"]);
  assert.equal(store.snapshot().L.confirming, true);
  assert.equal(store.snapshot().L.data.lockState, "unlocked");
  lockState = "locked";
  await store.refresh(["L"]);
  assert.equal(store.snapshot().L.confirming, undefined);
  assert.equal(store.snapshot().L.data.lockState, "locked");
});

test("一括更新の待機中に非表示にした機器を取得しない。完了済みのキャッシュも復活しない", async () => {
  const calls = [];
  const store = new StatusStore(async (id) => {
    calls.push(id);
    await flush();
    return { power: "off" };
  });
  const ids = ["a", "b", "c", "d"];
  store.setDevices(ids.map((id) => device(id)));
  const job = store.refresh(ids);
  await Promise.resolve();
  store.reset();
  clearDeviceCache();
  await job;
  assert.deepEqual(calls, ["a", "b", "c"]);
  assert.deepEqual(store.snapshot(), {});
  assert.equal(storage.size, 0);
});

test("パネルでは取得失敗・期限切れ・新規機器だけを再取得し、別の機器の時刻で鮮度を延ばさない", async () => {
  const now = 1_800_000_000_000;
  const data = { power: "on" };
  storage.set(CACHE.statuses, JSON.stringify({ entries: {
    a: { at: now - 120_001, data }, b: { at: now, data }, c: { at: now }, d: { at: now + 1, data },
  } }));
  const store = new StatusStore();
  store.setDevices(["a", "b", "c", "d", "e"].map((id) => device(id)));
  assert.deepEqual(store.syncCache(now), ["a", "c", "d", "e"]);
  assert.deepEqual(store.snapshot().b.data, data);
  assert.equal(store.snapshot().c.data, undefined);
  assert.ok(store.snapshot().c.error);
  storage.set(CACHE.statuses, JSON.stringify({ at: now, data: { a: data } }));
  assert.equal(store.syncCache(now).length, 5);
});

test("取得失敗で前回データを消し、失敗後の再試行でエラーを解除する", async () => {
  let fail = false;
  const store = new StatusStore(async () => {
    if (fail) throw { code: "network", detail: "test" };
    return { power: "on" };
  });
  store.setDevices([device("A")]);
  await store.refresh(["A"]);
  fail = true;
  await store.refresh(["A"]);
  assert.equal(store.snapshot().A.error.code, "network");
  assert.equal(store.snapshot().A.data, undefined);
  assert.deepEqual(Object.keys(JSON.parse(storage.get(CACHE.statuses)).entries.A).sort(), ["at", "pending"]);
  fail = false;
  await store.refresh(["A"]);
  assert.equal(store.snapshot().A.error, undefined);
});

test("一括操作で非表示・クラウド無効・独立した2回路・ロック・重複を除く", () => {
  const devices = [
    device("one"), device("hidden"), device("two", "Relay Switch 2PM"),
    device("off", "Plug Mini", false), device("lock", "Smart Lock Pro"),
  ];
  const map = new Map(devices.map((d) => [d.deviceId, d]));
  const members = groupMembers([...map.keys(), "one", "missing"], map, new Set(["hidden"]));
  assert.deepEqual(members, [devices[0]]);
  assert.equal(groupState(members, {}).waiting, true);
  assert.equal(groupState(members, { one: { error: "offline" } }).failed.length, 1);
  assert.equal(groupState(members, { one: { data: { power: "on" } } }).waiting, false);
});

test("片方で施錠したらもう片方の古い取得を取り消し、確認済みの結果だけで解除する", async (t) => {
  let reply;
  let count = 0;
  let lockState = "unlocked";
  const main = new StatusStore(async () => ({ lockState }));
  const tray = new StatusStore(() => {
    count++;
    return new Promise((resolve) => { reply = resolve; });
  });
  for (const store of [main, tray]) {
    t.after(store.reset);
    store.setDevices([device("L", "Smart Lock Pro")]);
  }
  await main.refresh(["L"]);
  assert.deepEqual(tray.syncCache(), []);
  const stale = tray.refresh(["L"]);
  await flush();
  main.afterCommand("L", { lockState: "locked" });
  tray.syncCache();
  reply({ lockState: "unlocked" });
  await stale;
  assert.equal(tray.snapshot().L.confirming, true);
  await tray.refresh(["L"]);
  assert.equal(count, 1);
  lockState = "locked";
  await main.refresh(["L"]);
  tray.syncCache();
  assert.equal(tray.snapshot().L.confirming, false);
  assert.equal(tray.snapshot().L.data.lockState, "locked");
  const expired = tray.snapshot().L.at + 120_000;
  assert.deepEqual(tray.syncCache(expired), ["L"]);
  assert.equal(tray.snapshot().L.data, undefined);
});

test("操作が反映されない場合は2回確認し、最後の実測値か失敗を残す", { timeout: 2000 }, async (t) => {
  for (const fail of [false, true]) {
    let calls = 0;
    const store = new StatusStore(async () => {
      calls++;
      if (fail && calls > 1) throw { code: "network" };
      return { lockState: "unlocked" };
    }, { check: 2, recheck: 2 });
    t.after(store.reset);
    store.setDevices([device("lock", "Smart Lock")]);
    await store.refresh(["lock"]);
    const done = new Promise((resolve) => {
      const unsubscribe = store.subscribe(() => {
        if (calls === 3 && !store.snapshot().lock.loading) {
          unsubscribe();
          resolve();
        }
      });
    });
    store.afterCommand("lock", { lockState: "locked" });
    await done;
    const entry = store.snapshot().lock;
    assert.equal(entry.confirming, undefined);
    if (fail) assert.equal(entry.error.code, "network");
    else assert.equal(entry.data.lockState, "unlocked");
    assert.equal(JSON.parse(storage.get(CACHE.statuses)).entries.lock.pending, false);
  }
});
