import { lazy, Suspense, useEffect, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { api, inTauri, type DeviceList } from "./api";
import { WindowControls } from "./components/WindowControls";
import { I18nProvider, useI18n } from "./i18n";

type Phase = "loading" | "onboarding" | { ready: true; devices?: DeviceList } | { error: unknown };

/** 同じフロントエンドをメインウィンドウとクイックパネルで使い分ける */
export const IS_PANEL = inTauri ? getCurrentWindow().label === "tray" : location.hash === "#tray";

const loadHome = () => import("./components/Home");
const Home = lazy(() => loadHome().then((m) => ({ default: m.Home })));
const Onboarding = lazy(() => import("./components/Onboarding").then((m) => ({ default: m.Onboarding })));
const TrayPanel = lazy(() => import("./components/TrayPanel").then((m) => ({ default: m.TrayPanel })));

export default function App() {
  return (
    <I18nProvider>
      <Suspense fallback={<div className="splash" data-tauri-drag-region />}>
        {IS_PANEL ? <TrayPanel /> : <MainWindow />}
      </Suspense>
    </I18nProvider>
  );
}

function MainWindow() {
  const { t, err } = useI18n();
  const [phase, setPhase] = useState<Phase>("loading");

  useEffect(() => {
    if (inTauri) api.setTrayLabels(t("tray.open"), t("tray.quit")).catch(() => {});
  }, [t]);

  useEffect(() => {
    if (phase !== "loading") return;
    // 認証情報の有無の確認中にホームを読み込む。パネル単独の起動時は不要。
    void loadHome().catch(() => {});
    let active = true;
    queueMicrotask(() => {
      if (!active) return;
      api.hasCredentials().then(
        (ok) => { if (active) setPhase(ok ? { ready: true } : "onboarding"); },
        (error) => { if (active) setPhase({ error }); },
      );
    });
    return () => { active = false; };
  }, [phase]);

  if (phase === "loading") return <div className="splash" data-tauri-drag-region />;
  if (phase === "onboarding") return <Onboarding onDone={(devices) => setPhase({ ready: true, devices })} />;
  if ("error" in phase) {
    return (
      <div className="onboarding">
        <div className="onboarding-drag" data-tauri-drag-region>
          <WindowControls placement="left" />
          <WindowControls placement="right" />
        </div>
        <div className="onboarding-card">
          <img src="/app-icon.svg" alt="" className="app-icon" width={64} height={64} />
          <h1>Switchbotter</h1>
          <p role="alert" className="form-error">{err(phase.error)}</p>
          <button autoFocus className="primary-btn" onClick={() => setPhase("loading")}>{t("upd.retry")}</button>
        </div>
      </div>
    );
  }
  return <Home initialList={phase.devices} onLogout={() => setPhase("onboarding")} />;
}
