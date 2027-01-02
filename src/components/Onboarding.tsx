import { useEffect, useState } from "react";
import { api, inTauri, type DeviceList } from "../api";
import { useI18n } from "../i18n";
import { useIdleRelease } from "../idle";
import { clearDeviceCache } from "../prefs";
import { Spinner } from "./Controls";
import { Icon } from "./Icon";
import { WindowControls } from "./WindowControls";

/** 初回セットアップ：トークンとシークレットを登録する */
export function Onboarding({ onDone }: { onDone: (devices: DeviceList) => void }) {
  const { t, err } = useI18n();
  const [token, setToken] = useState("");
  const [secret, setSecret] = useState("");
  const [reveal, setReveal] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useIdleRelease(!!(token || secret || busy || error));

  useEffect(() => {
    if (!reveal) return;
    const conceal = () => setReveal(false);
    window.addEventListener("blur", conceal);
    document.addEventListener("visibilitychange", conceal);
    return () => {
      window.removeEventListener("blur", conceal);
      document.removeEventListener("visibilitychange", conceal);
    };
  }, [reveal]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || (inTauri && (!token.trim() || !secret.trim()))) return;
    setReveal(false);
    setBusy(true);
    setError("");
    try {
      const devices = await api.saveCredentials(token.trim(), secret.trim());
      clearDeviceCache();
      onDone(devices);
    } catch (e) {
      setError(err(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="onboarding">
      <div className="onboarding-drag" data-tauri-drag-region>
        <WindowControls placement="left" />
        <WindowControls placement="right" />
      </div>
      <form className="onboarding-card" onSubmit={submit}>
        <img src="/app-icon.svg" alt="" className="app-icon" width={72} height={72} />
        <h1>{t("onb.title")}</h1>
        <p className="lead">{t(inTauri ? "onb.lead" : "onb.demo")}</p>

        {inTauri && (
          <>
            <ol className="steps">
              <li>{t("onb.step1")}</li>
              <li>{t("onb.step2")}</li>
              <li>{t("onb.step3")}</li>
            </ol>

            <label className="field">
              <span>{t("onb.token")}</span>
              <input
                className="text-input"
                value={token}
                disabled={busy}
                onChange={(e) => setToken(e.target.value)}
                type={reveal ? "text" : "password"}
                autoComplete="off"
                spellCheck={false}
                autoFocus
              />
            </label>
            <label className="field">
              <span>{t("onb.secret")}</span>
              <div className="input-with-btn">
                <input
                  className="text-input"
                  value={secret}
                  disabled={busy}
                  onChange={(e) => setSecret(e.target.value)}
                  type={reveal ? "text" : "password"}
                  autoComplete="off"
                  spellCheck={false}
                />
                <button
                  type="button"
                  className="icon-btn"
                  disabled={busy}
                  aria-pressed={reveal}
                  onClick={() => setReveal((r) => !r)}
                  title={reveal ? t("onb.hide") : t("onb.show")}
                >
                  <Icon name={reveal ? "eyeOff" : "eye"} size={16} />
                </button>
              </div>
            </label>
          </>
        )}

        {error && <div role="alert" className="form-error">{error}</div>}

        <button className="primary-btn" type="submit" disabled={busy || (inTauri && (!token.trim() || !secret.trim()))}>
          {busy ? <Spinner /> : null}
          {t(busy ? "onb.connecting" : inTauri ? "onb.connect" : "onb.demoStart")}
        </button>
        {inTauri && <p className="note">{t("onb.note")}</p>}
      </form>
    </div>
  );
}
