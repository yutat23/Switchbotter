// ウィンドウボタン（閉じる・最小化・最大化）のスタイル設定
import { useSyncExternalStore } from "react";
import { inTauri, loadLocal, saveLocal } from "./api";

export type WcStyle = "mac" | "graphite" | "windows" | "gnome" | "original";

/** 各スタイルと、ボタンを置く側 */
export const WC_STYLES: { id: WcStyle; side: "left" | "right" }[] = [
  { id: "original", side: "right" },
  { id: "mac", side: "left" },
  { id: "graphite", side: "left" },
  { id: "windows", side: "right" },
  { id: "gnome", side: "right" },
];

/** 既定のスタイル（Switchbotter 独自のデザイン） */
export const DEFAULT_WC_STYLE: WcStyle = "original";

export const sideOf = (s: WcStyle) => WC_STYLES.find((x) => x.id === s)?.side ?? "right";

const KEY = "windowControls";
const isStyle = (v: unknown): v is WcStyle => WC_STYLES.some((s) => s.id === v);

let current: WcStyle = (() => {
  // デモモード（ブラウザ）では ?wc=windows のように URL で指定できる（UI 確認用）
  const fromUrl = inTauri ? null : new URLSearchParams(location.search).get("wc");
  if (isStyle(fromUrl)) return fromUrl;
  const v = loadLocal<unknown>(KEY, DEFAULT_WC_STYLE);
  return isStyle(v) ? v : DEFAULT_WC_STYLE;
})();
const listeners = new Set<() => void>();

export function setWcStyle(s: WcStyle) {
  current = s;
  saveLocal(KEY, s);
  listeners.forEach((l) => l());
}

/** 現在のスタイル（変更されると再描画される） */
export function useWcStyle(): WcStyle {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => current,
  );
}
