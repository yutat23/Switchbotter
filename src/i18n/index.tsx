import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { inTauri, loadChoice, saveLocal } from "../api";
import ja from "./ja";
import type { Dict, MessageKey } from "./types";

export type { MessageKey } from "./types";

/** 対応言語（表示名は各言語の自称） */
export const LANGS = [
  { code: "ja", label: "日本語" },
  { code: "en", label: "English" },
  { code: "zh-CN", label: "简体中文" },
  { code: "zh-TW", label: "繁體中文" },
  { code: "ko", label: "한국어" },
  { code: "de", label: "Deutsch" },
  { code: "fr", label: "Français" },
] as const;

export type Lang = (typeof LANGS)[number]["code"];
export type LangSetting = Lang | "system";

// 日本語はエラー文言のフォールバックにも使う。ほかの辞書は選択されたときだけ開く。
const dictionaries = {
  en: () => import("./en"),
  de: () => import("./de"),
  fr: () => import("./fr"),
  ko: () => import("./ko"),
  "zh-CN": () => import("./zh-CN"),
  "zh-TW": () => import("./zh-TW"),
} satisfies Record<Exclude<Lang, "ja">, () => Promise<{ default: Dict }>>;

/** OS（WebView）の言語設定から表示言語を決める。該当がなければ英語 */
export function detectLang(): Lang {
  const prefs = navigator.languages?.length ? navigator.languages : [navigator.language];
  for (const raw of prefs) {
    const l = raw.toLowerCase();
    if (l.startsWith("zh")) return /tw|hk|mo|hant/.test(l) ? "zh-TW" : "zh-CN";
    const base = l.split("-")[0];
    const hit = LANGS.find((x) => x.code === base);
    if (hit) return hit.code;
  }
  return "en";
}

export const resolveLang = (s: LangSetting): Lang => (s === "system" ? detectLang() : s);

export type Params = Record<string, string | number>;
export type TFn = (key: MessageKey, params?: Params) => string;

export function makeT(dict: Dict): TFn {
  return (key, params) => {
    const s: string = dict[key] ?? ja[key] ?? key;
    if (!params) return s;
    return s.replace(/\{(\w+)\}/g, (m, k: string) => (k in params ? String(params[k]) : m));
  };
}

const isKey = (k: string): k is MessageKey => k in ja;

/** Rust から返るエラー（{ code, status?, detail? }）を表示用の文言にする */
export function errorMessage(e: unknown, t: TFn): string {
  if (e && typeof e === "object" && "code" in e) {
    const err = e as { code: string; status?: number; detail?: string };
    if (err.code === "api") {
      const key = `err.api${err.status}`;
      const base = isKey(key) ? t(key) : t("err.apiUnknown");
      return `${base} (${err.status}${err.detail ? `: ${err.detail}` : ""})`;
    }
    const key = `err.${err.code}`;
    if (isKey(key)) return t(key, { detail: err.detail ?? "" });
    return err.detail ?? err.code;
  }
  if (typeof e === "string") return e;
  if (e instanceof Error) return e.message;
  return String(e);
}

// ---------- React コンテキスト ----------

interface I18n {
  lang: Lang;
  setting: LangSetting;
  setSetting: (s: LangSetting) => void;
  /** 保存された設定を読み直す（別ウィンドウで変更されたとき用） */
  reload: () => void;
  t: TFn;
  /** エラーを表示用の文言にする */
  err: (e: unknown) => string;
}

// 開発中に辞書だけが再読み込みされても、各画面から同じコンテキストを参照する。
const I18nContext: React.Context<I18n | null> = import.meta.hot?.data.context ?? createContext<I18n | null>(null);
if (import.meta.hot) import.meta.hot.data.context = I18nContext;

const STORAGE_KEY = "lang";
function readLanguage() {
  const requested = !inTauri && typeof location !== "undefined" ? new URLSearchParams(location.search).get("lang") : null;
  const initial = LANGS.find(({ code }) => code === requested)?.code ?? "system";
  return loadChoice<LangSetting>(STORAGE_KEY, ["system", ...LANGS.map((l) => l.code)], initial);
}

export function I18nProvider({ children }: { children: ReactNode }) {
  const [setting, setSettingState] = useState<LangSetting>(readLanguage);
  const requested = resolveLang(setting);
  // 初期辞書も読み込み済みとして扱い、言語を切り替えてもホームや設定を作り直さない。
  const [loaded, setLoaded] = useState<{ lang: Lang; dict: Dict } | undefined>(
    () => requested === "ja" ? { lang: "ja", dict: ja } : undefined,
  );
  const lang = requested === "ja" ? "ja" : loaded?.lang ?? "ja";
  const dict = lang === "ja" ? ja : loaded!.dict;
  const t = useMemo(() => makeT(dict), [dict]);

  useEffect(() => {
    if (requested === "ja") return;
    let active = true;
    dictionaries[requested]().then(
      (module) => { if (active) setLoaded({ lang: requested, dict: module.default }); },
      () => { if (active) setLoaded({ lang: "ja", dict: ja }); },
    );
    return () => { active = false; };
  }, [requested]);

  const setSetting = useCallback((s: LangSetting) => {
    setSettingState(s);
    saveLocal(STORAGE_KEY, s);
  }, []);
  const reload = useCallback(() => setSettingState(readLanguage()), []);

  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

  // 別ウィンドウ（メイン ⇔ クイックパネル）で言語が変わったら追従する
  useEffect(() => {
    const onStorage = (e: StorageEvent) => e.key === STORAGE_KEY && reload();
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [reload]);

  const value = useMemo<I18n>(
    () => ({ lang, setting, setSetting, reload, t, err: (e) => errorMessage(e, t) }),
    [lang, setting, setSetting, reload, t],
  );
  if (requested !== "ja" && !loaded) return <div className="splash" data-tauri-drag-region />;
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18n {
  const ctx = useContext(I18nContext);
  if (!ctx) throw new Error("I18nProvider がありません");
  return ctx;
}
