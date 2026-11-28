import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { api, inTauri, loadLocal, saveLocal } from "../api";
import de from "./de";
import en from "./en";
import fr from "./fr";
import ja from "./ja";
import ko from "./ko";
import type { Dict, MessageKey } from "./types";
import zhCN from "./zh-CN";
import zhTW from "./zh-TW";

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

const DICTS: Record<Lang, Dict> = { ja, en, "zh-CN": zhCN, "zh-TW": zhTW, ko, de, fr };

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

export function makeT(lang: Lang): TFn {
  const dict = DICTS[lang];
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

const I18nContext = createContext<I18n | null>(null);

const STORAGE_KEY = "lang";

export function I18nProvider({ children }: { children: ReactNode }) {
  const [setting, setSettingState] = useState<LangSetting>(() => loadLocal<LangSetting>(STORAGE_KEY, "system"));
  const lang = resolveLang(setting);
  const t = useMemo(() => makeT(lang), [lang]);

  const setSetting = useCallback((s: LangSetting) => {
    setSettingState(s);
    saveLocal(STORAGE_KEY, s);
  }, []);
  const reload = useCallback(() => setSettingState(loadLocal<LangSetting>(STORAGE_KEY, "system")), []);

  useEffect(() => {
    document.documentElement.lang = lang;
    // トレイメニューの文言も合わせる
    if (inTauri) api.setTrayLabels(t("tray.open"), t("tray.quit")).catch(() => {});
  }, [lang, t]);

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
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18n {
  const ctx = useContext(I18nContext);
  if (!ctx) throw new Error("I18nProvider がありません");
  return ctx;
}
