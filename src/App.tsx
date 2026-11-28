import { useEffect, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { api, inTauri } from "./api";
import { Home } from "./components/Home";
import { Onboarding } from "./components/Onboarding";
import { TrayPanel } from "./components/TrayPanel";

type Phase = "loading" | "onboarding" | "ready";

/** 同じフロントエンドをメインウィンドウとクイックパネルで使い分ける */
export const IS_PANEL = inTauri ? getCurrentWindow().label === "tray" : location.hash === "#tray";

export default function App() {
  return IS_PANEL ? <TrayPanel /> : <MainWindow />;
}

function MainWindow() {
  const [phase, setPhase] = useState<Phase>("loading");

  useEffect(() => {
    api
      .hasCredentials()
      .then((ok) => setPhase(ok ? "ready" : "onboarding"))
      .catch(() => setPhase("onboarding"));
  }, []);

  if (phase === "loading") return <div className="splash" data-tauri-drag-region />;
  if (phase === "onboarding") return <Onboarding onDone={() => setPhase("ready")} />;
  return <Home onLogout={() => setPhase("onboarding")} />;
}
