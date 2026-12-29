// 自動アップデート（tauri-plugin-updater）の状態管理
//
// GitHub Releases の latest.json を確認し、新しいバージョンがあればダウンロードして署名を検証し、
// インストールして再起動する。メインウィンドウだけで使う（クイックパネルでは使わない）。
import { useSyncExternalStore } from "react";
import type { Update } from "@tauri-apps/plugin-updater";
import { inTauri, loadLocal, saveLocal } from "./api";

export const APP_VERSION = __APP_VERSION__;

export type UpdateState =
  | { phase: "idle" }
  | { phase: "checking" }
  | { phase: "latest" }
  | { phase: "available"; version: string }
  /** progress は 0〜1。サイズが分からないときは null */
  | { phase: "downloading"; version: string; progress: number | null }
  | { phase: "installing"; version: string }
  | { phase: "error"; kind: "check" | "install"; detail: string; version?: string };

/** ホームの初回表示から確認までの待ち時間と、その後の確認間隔 */
const AUTO_DELAY_MS = 5_000;
const AUTO_INTERVAL_MS = 6 * 60 * 60 * 1000;
const AUTO_KEY = "autoUpdate";

let state: UpdateState = { phase: "idle" };
let pending: Update | null = null;
/** 「あとで」を押したバージョン（このセッション中は通知を出さない） */
let dismissed: string | null = null;
let autoCheck = loadLocal<boolean>(AUTO_KEY, true);
const listeners = new Set<() => void>();

function set(next: UpdateState) {
  state = next;
  listeners.forEach((l) => l());
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

const detailOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** デモモード（ブラウザ）用の更新情報。?update で「新しいバージョンあり」を再現できる */
let demoInstalled = false;
const demoUpdate = () => (!demoInstalled && new URLSearchParams(location.search).has("update") ? "9.9.9" : null);

/**
 * 更新を確認する。
 * manual が false（自動確認）のときは、失敗しても画面にエラーを出さない。
 */
export async function checkForUpdate(manual = true): Promise<void> {
  if (updateInProgress()) return;
  const before = state;
  set({ phase: "checking" });
  try {
    let version: string | null;
    if (inTauri) {
      const { check } = await import("@tauri-apps/plugin-updater");
      const previous = pending;
      pending = await check({ timeout: 15_000 });
      if (previous && previous !== pending) void previous.close().catch(() => {});
      version = pending?.version ?? null;
    } else {
      await new Promise((r) => setTimeout(r, 600));
      version = demoUpdate();
    }
    set(version ? { phase: "available", version } : { phase: "latest" });
  } catch (e) {
    console.warn("アップデートの確認に失敗しました", e);
    set(manual ? { phase: "error", kind: "check", detail: detailOf(e) } : before);
  }
}

/** ダウンロードしてインストールし、アプリを再起動する */
export async function installUpdate(): Promise<void> {
  if (state.phase !== "available" && !(state.phase === "error" && state.kind === "install")) return;
  const version = pending?.version ?? ("version" in state ? state.version ?? "" : "");
  if (!inTauri) {
    // デモモードではダウンロードの進み方だけ再現する
    for (let i = 0; i <= 10; i++) {
      set({ phase: "downloading", version, progress: i / 10 });
      await new Promise((r) => setTimeout(r, 150));
    }
    set({ phase: "installing", version });
    await new Promise((r) => setTimeout(r, 500));
    demoInstalled = true;
    set({ phase: "latest" });
    return;
  }
  if (!pending) return;
  let total = 0;
  let received = 0;
  try {
    set({ phase: "downloading", version, progress: null });
    await pending.downloadAndInstall((ev) => {
      if (ev.event === "Started") {
        total = ev.data.contentLength ?? 0;
      } else if (ev.event === "Progress") {
        received += ev.data.chunkLength;
        set({ phase: "downloading", version, progress: total ? Math.min(received / total, 1) : null });
      } else if (ev.event === "Finished") {
        set({ phase: "installing", version });
      }
    });
    // Windows ではインストーラーが起動した時点でアプリが終了し、インストール後に再起動される。
    // macOS / Linux はここに戻ってくるので自分で再起動する。
    const { relaunch } = await import("@tauri-apps/plugin-process");
    await relaunch();
  } catch (e) {
    console.error("アップデートに失敗しました", e);
    set({ phase: "error", kind: "install", detail: detailOf(e), version });
  }
}

/** 通知を閉じる（設定画面からは引き続き更新できる） */
export function dismissUpdate() {
  if (state.phase === "error" && state.kind === "install" && state.version) {
    // インストールに失敗した通知を閉じたら「更新あり」に戻す（設定画面から再試行できる）
    set({ phase: "available", version: state.version });
  }
  if (state.phase === "available") dismissed = state.version;
  listeners.forEach((l) => l());
}

export function setAutoCheck(v: boolean) {
  autoCheck = v;
  saveLocal(AUTO_KEY, v);
  listeners.forEach((l) => l());
}

export function updateInProgress() {
  return state.phase === "checking" || state.phase === "downloading" || state.phase === "installing";
}

/**
 * ホームの初回表示後と一定間隔ごとに自動で確認する（自動確認がオフなら何もしない）。
 * 戻り値はタイマーの解除関数。
 */
export function startAutoCheck(): () => void {
  const tick = () => autoCheck && checkForUpdate(false);
  const first = setTimeout(tick, AUTO_DELAY_MS);
  const timer = setInterval(tick, AUTO_INTERVAL_MS);
  return () => {
    clearTimeout(first);
    clearInterval(timer);
  };
}

export function useUpdater() {
  const s = useSyncExternalStore(subscribe, () => state);
  const auto = useSyncExternalStore(subscribe, () => autoCheck);
  // 通知（バナー）を出すかどうか。ダウンロード中やインストール失敗は「あとで」に関係なく表示する
  const dismissedNow = useSyncExternalStore(subscribe, () => dismissed);
  const showBanner =
    (s.phase === "available" && s.version !== dismissedNow) ||
    s.phase === "downloading" ||
    s.phase === "installing" ||
    (s.phase === "error" && s.kind === "install");
  return { state: s, autoCheck: auto, showBanner };
}
