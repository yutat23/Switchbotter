import { useSyncExternalStore } from "react";

// 保存できなかった設定はウィンドウ内に残す。再試行では各キーの最新版だけを書き込む。
// 機器のキャッシュは連携解除後に復活しないよう再試行の対象から外す。
const pending = new Map<string, string>();
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export const useUnsavedSettings = () => useSyncExternalStore(subscribe, () => pending.size > 0);

function discard(key: string | null) {
  if (!pending.size) return;
  if (key === null) pending.clear();
  else pending.delete(key);
  if (!pending.size) listeners.forEach((listener) => listener());
}

// もう一方のウィンドウで保存済みの変更を、古い設定の再試行で上書きしない。
const onStorage = (event: StorageEvent) => discard(event.key);
window.addEventListener("storage", onStorage);
import.meta.hot?.dispose(() => window.removeEventListener("storage", onStorage));

export function loadLocal<T>(key: string, fallback: T): T {
  try {
    const raw = pending.get(key) ?? localStorage.getItem(key);
    if (raw == null) return fallback;
    const value: unknown = JSON.parse(raw);
    if (fallback != null && (value == null || typeof fallback !== typeof value
      || Array.isArray(fallback) !== Array.isArray(value))) return fallback;
    return value as T;
  } catch {
    return fallback;
  }
}

export function loadChoice<T extends number | string>(key: string, choices: readonly T[], fallback: T): T {
  const saved = loadLocal(key, fallback);
  return choices.includes(saved) ? saved : fallback;
}

function write(key: string, raw: string) {
  try {
    localStorage.setItem(key, raw);
  } catch {
    if (!key.startsWith("cache:")) {
      const notify = !pending.size;
      pending.set(key, raw);
      if (notify) listeners.forEach((listener) => listener());
    }
    return false;
  }
  discard(key);
  return true;
}

export function saveLocal(key: string, value: unknown) {
  try {
    const raw = JSON.stringify(value);
    return raw !== undefined && write(key, raw);
  } catch {
    return false;
  }
}

export function retrySettings() {
  for (const [key, value] of pending) write(key, value);
  return !pending.size;
}
