import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { loadModules, storage } from "./fixtures.mjs";

const [{ api }, { armIdleRelease, releaseEnabled, setReleaseEnabled, watchMacIdleRelease }] =
  await loadModules("api.ts", "idle.ts");
const delay = 5 * 60_000;

beforeEach(() => {
  storage.clear();
  globalThis.document = Object.assign(new EventTarget(), { hidden: false });
});
after(() => { delete globalThis.document; });

function observe(t, hasWork) {
  const release = t.mock.method(api, "releaseIdleWindow", async () => {});
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const stop = armIdleRelease(hasWork);
  t.after(stop);
  return { stop, requests: () => release.mock.callCount(), tick: (ms) => t.mock.timers.tick(ms) };
}

function hide(hidden) {
  document.hidden = hidden;
  document.dispatchEvent(new Event("visibilitychange"));
}

test("格納から5分後に一度だけ解放し、再表示時・監視終了時は予約を取り消す", (t) => {
  const { stop, requests, tick } = observe(t);
  assert.equal(releaseEnabled(), true);
  tick(delay);
  assert.equal(requests(), 0);
  hide(true);
  tick(delay - 1);
  hide(false);
  tick(delay);
  assert.equal(requests(), 0);
  hide(true);
  tick(delay - 1);
  assert.equal(requests(), 0);
  tick(1);
  tick(delay);
  assert.equal(requests(), 1);
  hide(false);
  hide(true);
  stop();
  tick(delay);
  hide(false);
  hide(true);
  tick(delay);
  assert.equal(requests(), 1);
});

test("非表示中に別の画面で省メモリをオフにした場合も解放しない", (t) => {
  document.hidden = true;
  const { requests, tick } = observe(t);
  const change = (enabled) => {
    setReleaseEnabled(enabled);
    window.dispatchEvent(Object.assign(new Event("storage"), { key: "releaseIdleWindows" }));
  };
  tick(10_000);
  change(false);
  tick(delay * 2);
  assert.equal(requests(), 0);
  change(true);
  tick(delay);
  assert.equal(requests(), 1);
});

test("操作の確認や更新処理が続いている間は解放を延期する", (t) => {
  let working = true;
  const { requests, tick } = observe(t, () => working);
  hide(true);
  tick(delay);
  assert.equal(requests(), 0);
  working = false;
  tick(delay);
  assert.equal(requests(), 1);
});

test("macOS と Windows の両方で省メモリを利用できる", async () => {
  const original = Object.getOwnPropertyDescriptor(navigator, "userAgent");
  try {
    for (const [agent, supported] of [
      ["Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15", true],
      ["Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36", true],
      ["Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36", false],
    ]) {
      Object.defineProperty(navigator, "userAgent", { configurable: true, value: agent });
      const [idle] = await loadModules("idle.ts");
      assert.equal(idle.supportsIdleRelease, supported, agent);
    }
  } finally {
    if (original) Object.defineProperty(navigator, "userAgent", original);
    else delete navigator.userAgent;
  }
});

test("非表示中に監視を解除して再開すると再開時点から5分待つ", (t) => {
  const { stop, requests, tick } = observe(t);
  hide(true);
  tick(delay - 1);
  stop();
  tick(delay);
  assert.equal(requests(), 0);
  const resume = armIdleRelease();
  t.after(resume);
  tick(delay - 1);
  assert.equal(requests(), 0);
  tick(1);
  assert.equal(requests(), 1);
});

test("期限直前の別画面からの設定変更を storage イベント到着前にも反映する", (t) => {
  const { requests, tick } = observe(t);
  hide(true);
  tick(delay - 1);
  setReleaseEnabled(false);
  tick(1);
  assert.equal(requests(), 0);
});

test("macOS の解放通知は自分の画面だけで受け、操作中・設定オフ・監視終了後は応答しない", async (t) => {
  const requests = [];
  const ready = [];
  t.mock.method(api, "releaseIdleWindow", async (generation) => { requests.push(generation); });
  t.mock.method(api, "setIdleReleaseReady", async (value) => { ready.push(value); });
  let notify;
  const off = t.mock.fn();
  let busy = true;
  const stop = watchMacIdleRelease(() => busy, {
    label: "tray",
    listen: async (name, callback) => {
      assert.equal(name, "idle-release-due-tray");
      notify = callback;
      return off;
    },
  });
  await Promise.resolve();
  assert.deepEqual(ready, [true]);
  notify({ payload: 4 });
  busy = false;
  setReleaseEnabled(false);
  notify({ payload: 5 });
  const changed = () => window.dispatchEvent(Object.assign(new Event("storage"), { key: "releaseIdleWindows" }));
  changed();
  setReleaseEnabled(true);
  changed();
  notify({ payload: 6 });
  stop();
  changed();
  notify({ payload: 7 });
  assert.deepEqual(requests, [6]);
  assert.deepEqual(ready, [true, false, true, false]);
  assert.equal(off.mock.callCount(), 1);
});

test("macOS で通知の登録中に編集を始めても遅れて解放を許可しない", async (t) => {
  const ready = t.mock.method(api, "setIdleReleaseReady", async () => {});
  const off = t.mock.fn();
  const stop = watchMacIdleRelease(undefined, { label: "main", listen: async () => off });
  stop();
  await Promise.resolve();
  assert.equal(ready.mock.callCount(), 0);
  assert.equal(off.mock.callCount(), 1);
});

test("macOS で省メモリがオフなら予約せず、設定の全消去で既定値に戻す", async (t) => {
  setReleaseEnabled(false);
  const ready = [];
  t.mock.method(api, "setIdleReleaseReady", async (value) => { ready.push(value); });
  const stop = watchMacIdleRelease(undefined, { label: "main", listen: async () => () => {} });
  t.after(stop);
  await Promise.resolve();
  window.dispatchEvent(Object.assign(new Event("storage"), { key: "favorites" }));
  assert.deepEqual(ready, [false]);
  storage.clear();
  window.dispatchEvent(Object.assign(new Event("storage"), { key: null }));
  assert.deepEqual(ready, [false, true]);
});
