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
    }, { check: 2, rechecks: [2], lockRechecks: [2] });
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

test("短時間のシーン実行をまとめ、表示中の操作できる機器だけを再取得する", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_800_000_000_000 });
  const calls = [];
  const store = new StatusStore(async (id) => {
    calls.push(id);
    if (id === "lock") return { lockState: "locked" };
    if (id === "meter") return { temperature: 20 };
    return { power: "off" };
  });
  t.after(store.reset);
  const devices = [device("A"), device("lock", "Smart Lock"), device("meter", "Hub 2"),
    device("cloudOff", "Plug", false), device("B")];
  store.setDevices(devices);
  await store.refresh(["A", "lock", "meter"]);
  calls.length = 0;
  store.afterScene();
  assert.equal(store.snapshot().lock.confirming, true);
  assert.equal(store.snapshot().lock.data, undefined);
  assert.equal(store.snapshot().meter.data.temperature, 20);
  assert.equal(store.hasWork(), true);
  t.mock.timers.tick(3000);
  store.afterScene();
  store.setDevices(devices.slice(0, -1));
  await store.refresh(["A", "lock"]);
  t.mock.timers.tick(3999);
  await flush();
  assert.deepEqual(calls, []);
  t.mock.timers.tick(1);
  await flush();
  assert.deepEqual(calls, ["A", "lock"]);
  assert.equal(store.snapshot().lock.data.lockState, "locked");
  assert.equal(store.hasWork(), false);
  assert.equal(store.snapshot().B, undefined);
  store.afterScene();
  store.reset();
  t.mock.timers.tick(4000);
  await flush();
  assert.equal(calls.length, 2);
});

test("個別操作の確認中にシーンが実行されたら、両画面で古い予約を破棄してシーン後の実測値を使う", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1_800_000_000_000 });
  let calls = 0;
  const main = new StatusStore(async () => { calls++; return { power: "off" }; });
  const tray = new StatusStore(async () => ({ power: "off" }));
  for (const store of [main, tray]) {
    t.after(store.reset);
    store.setDevices([device("A")]);
  }
  main.afterCommand("A", { power: "on" });
  tray.syncCache();
  assert.equal(tray.snapshot().A.data.power, "on");
  t.mock.timers.tick(3000);
  tray.afterScene();
  main.followScene(Date.now());
  assert.equal(main.snapshot().A.data, undefined);
  assert.equal(tray.snapshot().A.data, undefined);
  t.mock.timers.tick(3999);
  await flush();
  assert.equal(calls, 0);
  t.mock.timers.tick(1);
  await flush();
  assert.equal(calls, 1);
  const { entries } = JSON.parse(storage.get(CACHE.statuses));
  assert.equal(entries.A.pending, false);
  assert.equal(entries.A.data.power, "off");
  assert.equal(main.hasWork(), false);
  assert.equal(tray.hasWork(), false);
});

test("遅れて届いたシーン通知で後続の個別操作を取り消さない", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1_800_000_000_000 });
  const store = new StatusStore(async () => ({ power: "on" }));
  t.after(store.reset);
  store.setDevices([device("A")]);
  const scene = Date.now();
  t.mock.timers.tick(100);
  store.afterCommand("A", { power: "on" });
  store.followScene(scene);
  assert.equal(store.snapshot().A.data.power, "on");
  t.mock.timers.tick(4000);
  await flush();
  assert.equal(store.hasWork(), false);
});

test("シーン前に開始した取得を破棄し、パネルを開き直しても古い状態を使わない", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1_800_000_000_000 });
  let resolve;
  const main = new StatusStore(() => new Promise((finish) => { resolve = finish; }));
  const tray = new StatusStore(async () => ({ power: "off" }));
  for (const store of [main, tray]) {
    t.after(store.reset);
    store.setDevices([device("A")]);
  }
  await tray.refresh(["A"]);
  const before = main.refresh(["A"]);
  await flush();
  main.afterScene();
  tray.syncCache();
  assert.equal(tray.snapshot().A.data, undefined);
  resolve({ power: "on" });
  await before;
  assert.equal(main.snapshot().A.data, undefined);
  main.reset();
  tray.reset();
  t.mock.timers.tick(5000);
  tray.setDevices([device("A")]);
  assert.deepEqual(tray.syncCache(), ["A"]);
  assert.equal(tray.snapshot().A?.data, undefined);
  await tray.refresh(["A"]);
  assert.deepEqual(tray.syncCache(), []);
});

test("ロックの1回目の通信失敗後も操作を再開せず、最終確認の不一致は実測値と一緒に共有する", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1_800_000_000_000 });
  let fail = false;
  const main = new StatusStore(async () => {
    if (fail) throw { code: "network" };
    return { lockState: "locked" };
  });
  const tray = new StatusStore();
  for (const store of [main, tray]) {
    t.after(store.reset);
    store.setDevices([device("L", "Smart Lock")]);
  }
  await main.refresh(["L"]);
  main.afterCommand("L", { lockState: "unlocked" });
  fail = true;
  t.mock.timers.tick(4000);
  await flush();
  tray.syncCache();
  assert.equal(main.snapshot().L.confirming, true);
  assert.equal(tray.snapshot().L.confirming, true);
  fail = false;
  for (const delay of [8000, 15_000]) {
    t.mock.timers.tick(delay);
    await flush();
    tray.syncCache();
    assert.equal(main.snapshot().L.confirming, true);
    assert.equal(tray.snapshot().L.confirming, true);
  }
  t.mock.timers.tick(29_999);
  await flush();
  assert.equal(tray.snapshot().L.confirming, true);
  t.mock.timers.tick(1);
  await flush();
  tray.syncCache();
  for (const store of [main, tray]) {
    assert.equal(store.snapshot().L.data.lockState, "locked");
    assert.equal(store.snapshot().L.lockMismatch, true);
    assert.ok(!store.snapshot().L.confirming);
  }
  await main.refresh(["L"]);
  assert.ok(!main.snapshot().L.lockMismatch);
});

test("施錠の反映が遅れて古い状態が返っても、確認を続けて反映後の状態で確定する", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1_800_000_000_000 });
  let lockState = "unlocked";
  let calls = 0;
  const store = new StatusStore(async () => { calls++; return { lockState }; });
  t.after(store.reset);
  store.setDevices([device("L", "Smart Lock")]);
  await store.refresh(["L"]);
  store.afterCommand("L", { lockState: "locked" });
  for (const delay of [4000, 8000]) {
    t.mock.timers.tick(delay);
    await flush();
    assert.equal(store.snapshot().L.confirming, true);
  }
  lockState = "locked";
  t.mock.timers.tick(15_000);
  await flush();
  assert.equal(store.snapshot().L.data.lockState, "locked");
  assert.ok(!store.snapshot().L.confirming && !store.snapshot().L.lockMismatch);
  // 反映を確認したら、残りの確認で API を呼ばない。
  t.mock.timers.tick(60_000);
  await flush();
  assert.equal(calls, 4);
});

test("操作後の詰まりはすぐに知らせて操作し直せるようにし、遅れて届いた古い詰まりなら反映後の状態に直す", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1_800_000_000_000 });
  let lockState = "unlocked";
  const main = new StatusStore(async () => ({ lockState }));
  const tray = new StatusStore();
  for (const store of [main, tray]) {
    t.after(store.reset);
    store.setDevices([device("L", "Smart Lock")]);
  }
  await main.refresh(["L"]);
  main.afterCommand("L", { lockState: "locked" });
  lockState = "jammed";
  for (const delay of [4000, 8000]) {
    t.mock.timers.tick(delay);
    await flush();
    tray.syncCache();
    for (const store of [main, tray]) {
      assert.equal(store.snapshot().L.data.lockState, "jammed");
      assert.ok(!store.snapshot().L.confirming);
      assert.equal(store.snapshot().L.lockMismatch, true);
    }
  }
  lockState = "locked";
  t.mock.timers.tick(15_000);
  await flush();
  tray.syncCache();
  for (const store of [main, tray]) {
    assert.equal(store.snapshot().L.data.lockState, "locked");
    assert.ok(!store.snapshot().L.lockMismatch);
  }
  assert.equal(main.hasWork(), false);
});

test("施錠・解錠の確認中にシーンを実行しても、反映前の状態で確定しない", async (t) => {
  for (const runner of ["main", "tray"]) {
    storage.clear();
    t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1_800_000_000_000 });
    let lockState = "locked";
    const stores = Object.fromEntries(["main", "tray"].map((name) => [name, new StatusStore(async () => ({ lockState }))]));
    const { main, tray } = stores;
    for (const store of [main, tray]) {
      t.after(store.reset);
      store.setDevices([device("L", "Smart Lock")]);
    }
    await main.refresh(["L"]);
    main.afterCommand("L", { lockState: "unlocked" });
    tray.syncCache();
    t.mock.timers.tick(2000);
    stores[runner].afterScene();
    // 別画面には storage イベントでシーンと状態が届く。
    const other = runner === "main" ? tray : main;
    other.followScene(JSON.parse(storage.get(CACHE.lastScene)));
    for (const store of [main, tray]) store.syncCache(Date.now(), false);
    for (const delay of [4000, 8000]) {
      t.mock.timers.tick(delay);
      await flush();
      for (const store of [main, tray]) store.syncCache(Date.now(), false);
      for (const store of [main, tray]) assert.equal(store.snapshot().L.confirming, true, runner);
    }
    lockState = "unlocked";
    t.mock.timers.tick(15_000);
    await flush();
    tray.syncCache(Date.now(), false);
    for (const store of [main, tray]) {
      assert.equal(store.snapshot().L.data.lockState, "unlocked", runner);
      assert.ok(!store.snapshot().L.confirming && !store.snapshot().L.lockMismatch);
      store.reset();
    }
    t.mock.timers.reset();
  }
});
