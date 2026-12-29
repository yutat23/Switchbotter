import { useEffect } from "react";
import { api, inTauri } from "./api";
import { loadLocal, saveLocal, useUnsavedSettings } from "./storage";

const KEY = "releaseIdleWindows";
const DELAY = 5 * 60_000;
export const supportsIdleRelease = navigator.userAgent.includes("Windows");
export const releaseEnabled = () => loadLocal(KEY, true);
export const setReleaseEnabled = (enabled: boolean) => saveLocal(KEY, enabled);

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
  const changed = (e: StorageEvent) => {
    if (e.key === KEY || e.key === null) schedule();
  };
  document.addEventListener("visibilitychange", schedule);
  window.addEventListener("storage", changed);
  schedule();
  return () => {
    clearTimeout(timer);
    document.removeEventListener("visibilitychange", schedule);
    window.removeEventListener("storage", changed);
  };
}

export function useIdleRelease(blocked: boolean, hasWork?: () => boolean) {
  const unsaved = useUnsavedSettings();
  useEffect(() => {
    if (inTauri && supportsIdleRelease && !blocked && !unsaved) return armIdleRelease(hasWork);
  }, [blocked, unsaved, hasWork]);
}
