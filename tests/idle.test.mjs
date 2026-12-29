import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { loadModules, storage } from "./fixtures.mjs";

const [{ api }, { armIdleRelease, releaseEnabled, setReleaseEnabled }] =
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
