import { useEffect } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { api, inTauri, isMac } from "./api";
import { loadLocal, saveLocal, useUnsavedSettings } from "./storage";

const KEY = "releaseIdleWindows";
const DELAY = 5 * 60_000;
export const supportsIdleRelease = isMac || navigator.userAgent.includes("Windows");
export const releaseEnabled = () => loadLocal(KEY, true);
export const setReleaseEnabled = (enabled: boolean) => saveLocal(KEY, enabled);

/** 初期値と、もう一方の画面からの設定変更・全消去を反映する。 */
function watchReleaseSetting(sync: () => void) {
  const changed = (e: StorageEvent) => {
    if (e.key === KEY || e.key === null) sync();
  };
  window.addEventListener("storage", changed);
  sync();
  return () => window.removeEventListener("storage", changed);
}

/** macOS では格納と再表示を Rust 側で判定する。非表示中の WebKit のタイマーには頼らない。 */
export function watchMacIdleRelease(hasWork?: () => boolean, target = getCurrentWindow()) {
  let stopped = false;
  let unlisten: (() => void) | undefined;
  const ready = (value: boolean) => void api.setIdleReleaseReady(value).catch(() => {});
  void target.listen<number>(`idle-release-due-${target.label}`, ({ payload }) => {
    if (stopped || !releaseEnabled() || hasWork?.()) return;
    void api.releaseIdleWindow(payload).catch(() => {});
  }).then((off) => {
    if (stopped) return off();
    const stopWatching = watchReleaseSetting(() => ready(releaseEnabled()));
    unlisten = () => {
      stopWatching();
      ready(false);
      off();
    };
  }).catch(() => {});
  return () => {
    stopped = true;
    unlisten?.();
  };
}

/** 格納中だけ1回のタイマーを持つ。復帰・設定変更・画面の破棄で解除する。 */
export function armIdleRelease(hasWork?: () => boolean) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const schedule = () => {
    clearTimeout(timer);
    if (!document.hidden || !releaseEnabled()) return;
    timer = setTimeout(() => {
      if (!document.hidden || !releaseEnabled()) return;
      if (hasWork?.()) return schedule();
      // 実際にトレイに格納されているかはウィンドウを所有する Rust 側でも確認する。
      void api.releaseIdleWindow().catch(() => {});
    }, DELAY);
  };
  document.addEventListener("visibilitychange", schedule);
  const stopWatching = watchReleaseSetting(schedule);
  return () => {
    clearTimeout(timer);
    document.removeEventListener("visibilitychange", schedule);
    stopWatching();
  };
}

export function useIdleRelease(blocked: boolean, hasWork?: () => boolean) {
  const unsaved = useUnsavedSettings();
  useEffect(() => {
    if (!inTauri || !supportsIdleRelease || blocked || unsaved) return;
    return isMac ? watchMacIdleRelease(hasWork) : armIdleRelease(hasWork);
  }, [blocked, unsaved, hasWork]);
}
