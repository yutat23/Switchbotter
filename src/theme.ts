import { useSyncExternalStore } from "react";
import { inTauri, loadChoice, saveLocal } from "./api";

const options = ["system", "light", "dark"] as const;
export type Theme = (typeof options)[number];
const read = () => loadChoice("theme", options, "system");
const media = matchMedia("(prefers-color-scheme: dark)");
const listeners = new Set<() => void>();
const preview = inTauri ? null : new URLSearchParams(location.search).get("theme");
let preference: Theme = preview === "light" || preview === "dark" ? preview : read();
let vibrancy = false;

function applyTheme() {
  const system = media.matches ? "dark" : "light";
  const theme = preference === "system" ? system : preference;
  const root = document.documentElement;
  root.dataset.theme = theme;
  // 反対色の Mica / すりガラスが透ける場合はサイドバーを不透明にする。
  root.classList.toggle("vibrancy", vibrancy && theme === system);
}

export function initTheme() {
  applyTheme();
  const changed = () => applyTheme();
  if (media.addEventListener) media.addEventListener("change", changed);
  else media.addListener(changed);
  const storage = (e: StorageEvent) => {
    if (e.key !== "theme" && e.key !== null) return;
    preference = read();
    applyTheme();
    listeners.forEach((f) => f());
  };
  window.addEventListener("storage", storage);
  import.meta.hot?.dispose(() => {
    if (media.removeEventListener) media.removeEventListener("change", changed);
    else media.removeListener(changed);
    window.removeEventListener("storage", storage);
  });
}

export function setVibrancy(enabled: boolean) {
  vibrancy = enabled;
  applyTheme();
}

export function setTheme(theme: Theme) {
  preference = theme;
  applyTheme();
  listeners.forEach((f) => f());
  return saveLocal("theme", theme);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export const useTheme = () => useSyncExternalStore(subscribe, () => preference);
