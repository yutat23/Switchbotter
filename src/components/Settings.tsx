import { useEffect, useState, type ReactNode } from "react";
import { api, isMac } from "../api";
import { LANGS, useI18n, type LangSetting, type MessageKey } from "../i18n";
import { INTERVALS } from "../prefs";
import { releaseEnabled, setReleaseEnabled, supportsIdleRelease } from "../idle";
import { setTheme, useTheme, type Theme } from "../theme";
import { APP_VERSION, checkForUpdate, installUpdate, setAutoCheck, useUpdater } from "../updater";
import { setWcStyle, useWcStyle, WC_STYLES } from "../windowControls";
import { focusConfirmation, moveRadio, Segmented, Spinner, StorageWarning, Toggle, useConfirmation } from "./Controls";
import { Icon, type IconName } from "./Icon";
import { Sheet } from "./Sheet";
import { ControlsView } from "./WindowControls";

interface Props {
  interval: number;
  statusDeviceCount: number;
  historyDeviceCount: number;
  historyBackground: boolean | undefined;
  historyBusy: boolean;
  historySaveError: unknown;
  recordingWarning: ReactNode;
  onHistoryBackgroundChange: (v: boolean) => void;
  onClearHistory: () => Promise<void>;
  hiddenItems: { id: string; name: string }[];
  onIntervalChange: (min: number) => void;
  onUnhide: (id: string) => void;
  onResetOrder: () => boolean;
  onLogout: () => Promise<void>;
  onClose: () => void;
}

/** macOS のシート風の設定ダイアログ */
export function Settings({
  interval,
  statusDeviceCount,
  historyDeviceCount,
  historyBackground,
  historyBusy,
  historySaveError,
  recordingWarning,
  onHistoryBackgroundChange,
  onClearHistory,
  hiddenItems,
  onIntervalChange,
  onUnhide,
  onResetOrder,
  onLogout,
  onClose,
}: Props) {
  const { t, err, lang, setting, setSetting } = useI18n();
  const wcStyle = useWcStyle();
  const theme = useTheme();
  const { state: upd, autoCheck } = useUpdater();
  const [autostart, setAutostart] = useState<boolean | null>(null);
  const [autostartBusy, setAutostartBusy] = useState(false);
  const [autostartError, setAutostartError] = useState("");
  const [releaseIdle, setReleaseIdle] = useState(releaseEnabled);

  useEffect(() => {
    setAutostartError("");
    let disposed = false;
    api.getAutostart().then((v) => { if (!disposed) setAutostart(v); }).catch((e) => {
      if (!disposed) {
        setAutostart(null);
        setAutostartError(err(e));
      }
    });
    return () => { disposed = true; };
  }, []);
  const perDay = interval ? Math.round((1440 / interval) * statusDeviceCount) : 0;
  const tray = t(isMac ? "common.trayMac" : "common.trayWin");
  const releaseLabel = t(isMac ? "set.releaseIdleMac" : "set.releaseIdle");
  const mod = isMac ? "⌘" : "Ctrl+";

  // アップデートの状態を1行で表す
  const updateStatus = (() => {
    switch (upd.phase) {
      case "checking":
        return t("upd.checking");
      case "latest":
        return t("upd.latest");
      case "available":
        return t("upd.available", { v: upd.version });
      case "downloading":
        return t("upd.downloading", { p: upd.progress === null ? "" : `${Math.round(upd.progress * 100)}%` });
      case "installing":
        return t("upd.installing");
      case "error":
        return `${t(upd.kind === "check" ? "upd.checkFailed" : "upd.installFailed")}: ${upd.detail}`;
      default:
        return "";
    }
  })();
  const updateBusy = upd.phase === "checking" || upd.phase === "downloading" || upd.phase === "installing";
  const canInstall = upd.phase === "available" || (upd.phase === "error" && upd.kind === "install");

  const changeAutostart = async (v: boolean) => {
    if (autostartBusy) return;
    setAutostartBusy(true);
    setAutostartError("");
    try {
      await api.setAutostart(v);
      setAutostart(v);
    } catch (e) {
      setAutostartError(err(e));
    } finally {
      setAutostartBusy(false);
    }
  };

  return (
    <Sheet className="settings" label={t("set.title")} onClose={onClose}>
      <div className="sheet-title">
        <h2>{t("set.title")}</h2>
        <button className="primary-btn compact" onClick={onClose}>{t("set.done")}</button>
      </div>
      <StorageWarning />
      <div className="sheet-content">

        <section className="group">
          <div className="group-row">
            <div>
              <div className="row-title">{t("set.language")}</div>
              <div className="row-sub">{t("set.languageSub")}</div>
            </div>
            <select className="select" aria-label={t("set.language")} value={setting} onChange={(e) => setSetting(e.target.value as LangSetting)}>
              <option value="system">{t("set.langSystem")}</option>
              {LANGS.map((l) => (
                <option key={l.code} value={l.code}>
                  {l.label}
                </option>
              ))}
            </select>
          </div>
          <div className="group-row">
            <div>
              <div className="row-title">{t("set.theme")}</div>
            </div>
            <Segmented<Theme>
              label={t("set.theme")}
              options={[
                { value: "system", label: t("set.themeSystem") },
                { value: "light", label: t("set.light") },
                { value: "dark", label: t("set.dark") },
              ]}
              value={theme}
              onChange={setTheme}
            />
          </div>
          {/* macOS ではネイティブのボタンを使うため、選択肢は Windows / Linux のみ */}
          {!isMac && (
            <div className="group-row column">
              <div>
                <div className="row-title">{t("set.wc")}</div>
                <div className="row-sub">{t("set.wcSub")}</div>
              </div>
              <div className="wc-picker" role="radiogroup" aria-label={t("set.wc")}>
                {WC_STYLES.map((s, index) => (
                  <button
                    key={s.id}
                    role="radio"
                    tabIndex={wcStyle === s.id ? 0 : -1}
                    aria-checked={wcStyle === s.id}
                    onKeyDown={(e) => moveRadio(e, index, WC_STYLES.length, (i) => setWcStyle(WC_STYLES[i].id))}
                    className={`wc-option${wcStyle === s.id ? " active" : ""}`}
                    onClick={() => setWcStyle(s.id)}
                  >
                    <div className={`wc-preview side-${s.side}`}>
                      <ControlsView style={s.id} preview />
                    </div>
                    <span>{t(`wc.style.${s.id}`)}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </section>

        <section className="group">
          <div className="group-row">
            <div>
              <div className="row-title">{t("set.refresh")}</div>
              <div className="row-sub">
                {interval ? t("set.refreshCalls", { n: perDay.toLocaleString(lang) }) : t("set.refreshManual")}
              </div>
            </div>
            <Segmented
              label={t("set.refresh")}
              options={INTERVALS.map((v) => ({ value: v, label: v ? t("set.min", { n: v }) : t("set.off") }))}
              value={interval}
              onChange={onIntervalChange}
            />
          </div>
          {perDay > 8000 && <div className="group-row warn">{t("set.refreshWarn")}</div>}
        </section>

        <section className="group">
          <div className="group-row" aria-busy={historyBusy || (historyBackground == null && !recordingWarning)}>
            <div>
              <div className="row-title">{t("set.history")}</div>
              {historyBackground != null && (
                <div className="row-sub">
                  {t("set.historySub", { count: historyDeviceCount, n: (historyDeviceCount * 144).toLocaleString(lang) })}
                </div>
              )}
            </div>
            {historyBackground != null ? (
              <Toggle checked={historyBackground} disabled={historyBusy} onChange={onHistoryBackgroundChange} label={t("set.history")} />
            ) : !recordingWarning && <Spinner />}
          </div>
          {historySaveError != null && <div className="group-row warn" role="alert">{err(historySaveError)}</div>}
          {recordingWarning}
          <div className="group-row">
            <div>
              <div className="row-title">{t("set.historyData")}</div>
              <div className="row-sub">{t("set.historyDataSub")}</div>
            </div>
            <SettingsAction icon="trash" label="set.historyClear" confirm="set.historyClearConfirm"
              success="hist.cleared" run={onClearHistory} />
          </div>
        </section>

        <section className="group">
          <div className="group-row">
            <div>
              <div className="row-title">{t("set.autostart")}</div>
              <div className="row-sub">
                {t("set.autostartSub", { tray })}
                {autostartError && <span className="err-text"> — {autostartError}</span>}
              </div>
            </div>
            <Toggle checked={!!autostart} disabled={autostart === null || autostartBusy} onChange={changeAutostart} label={t("set.autostart")} />
          </div>
          {supportsIdleRelease && (
            <div className="group-row">
              <div>
                <div className="row-title">{releaseLabel}</div>
                <div className="row-sub">{t("set.releaseIdleSub")}</div>
              </div>
              <Toggle checked={releaseIdle} label={releaseLabel} onChange={(enabled) => {
                setReleaseEnabled(enabled);
                setReleaseIdle(enabled);
              }} />
            </div>
          )}
          <div className="group-row">
            <div>
              <div className="row-title">{t("set.shortcut")}</div>
              <div className="row-sub">{t("set.shortcutSub")}</div>
            </div>
            <kbd>{isMac ? "⌘ ⌥ S" : "Ctrl + Alt + S"}</kbd>
          </div>
          <div className="group-row">
            <div>
              <div className="row-title">{t("set.panel")}</div>
              <div className="row-sub">{t("set.panelSub", { tray })}</div>
            </div>
          </div>
        </section>

        <section className="group">
          <div className="group-row">
            <div>
              <div className="row-title">{t("set.order")}</div>
              <div className="row-sub">{t("set.orderSub")}</div>
            </div>
            <SettingsAction label="set.reset" success="home.orderReset" run={onResetOrder} />
          </div>
          <div className="group-row column">
            <div>
              <div className="row-title">{t("set.hidden")}</div>
              <div className="row-sub">{hiddenItems.length ? t("set.hiddenSub") : t("set.hiddenNone")}</div>
            </div>
            {hiddenItems.length > 0 && (
              <div className="hidden-list">
                {hiddenItems.map((h) => (
                  <button key={h.id} className="pill" onClick={() => onUnhide(h.id)} title={t("set.unhide")}>
                    <Icon name="eye" size={13} />
                    {h.name}
                  </button>
                ))}
              </div>
            )}
          </div>
        </section>

        <section className="group">
          <div className="group-row">
            <div>
              <div className="row-title">{t("upd.title", { v: APP_VERSION })}</div>
              {updateStatus && (
                <div className={`row-sub${upd.phase === "error" ? " err-text" : ""}`}>{updateStatus}</div>
              )}
            </div>
            {canInstall ? (
              <button className="primary-btn compact" onClick={installUpdate}>
                {t("upd.install")}
              </button>
            ) : (
              <button className="pill" disabled={updateBusy} onClick={() => checkForUpdate(true)}>
                {updateBusy && <Spinner />}
                {t("upd.check")}
              </button>
            )}
          </div>
          <div className="group-row">
            <div>
              <div className="row-title">{t("upd.auto")}</div>
              <div className="row-sub">{t("upd.autoSub")}</div>
            </div>
            <Toggle checked={autoCheck} onChange={setAutoCheck} label={t("upd.auto")} />
          </div>
        </section>

        <section className="group">
          <div className="group-row">
            <div>
              <div className="row-title">{t("set.account")}</div>
              <div className="row-sub">{t("set.accountSub")}</div>
            </div>
            <SettingsAction icon="logout" label="set.logout" confirm="set.logoutConfirm" run={onLogout} />
          </div>
        </section>

        <section className="group">
          <div className="group-row">
            <div>
              <div className="row-title">{t("set.star")}</div>
              <div className="row-sub">{t("set.starSub")}</div>
            </div>
            <SettingsAction label="set.github" run={() => api.openGithub("repository")} />
          </div>
          <div className="group-row">
            <div>
              <div className="row-title">{t("set.feedback")}</div>
              <div className="row-sub">{t("set.feedbackSub")}</div>
            </div>
            <SettingsAction label="set.issue" run={() => api.openGithub("newIssue")} />
          </div>
        </section>

        <div className="sheet-footer">
          <span className="muted">
            Switchbotter {APP_VERSION} · {t("set.keys", { r: `${mod}R`, f: `${mod}F`, s: `${mod},` })}
          </span>
        </div>
      </div>
    </Sheet>
  );
}

/** 確認操作はフォーカスが外れたら解除し、結果はダイアログ内に表示する。 */
function SettingsAction({ icon, label, confirm, success, run }: {
  icon?: IconName;
  label: MessageKey;
  confirm?: MessageKey;
  success?: MessageKey;
  run: () => void | boolean | Promise<void>;
}) {
  const { t, err } = useI18n();
  const confirmation = useConfirmation(5000);
  const { armed } = confirmation;
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<"done" | { error: unknown } | null>(null);
  useEffect(() => {
    if (result !== "done") return;
    const timer = setTimeout(() => setResult(null), 5000);
    return () => clearTimeout(timer);
  }, [result]);

  const activate = async () => {
    if (busy) return;
    setResult(null);
    if (confirm && !confirmation.confirm()) return;
    setBusy(true);
    try {
      const saved = await run();
      if (success && saved !== false) setResult("done");
    } catch (error) {
      setResult({ error });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="settings-action">
      <button className={`pill${armed ? " danger" : ""}`} disabled={busy} onClick={activate}
        onMouseDown={confirm ? focusConfirmation : undefined}
        onKeyDown={(e) => { if (e.repeat && e.key === "Enter") e.preventDefault(); }}
        onBlur={confirmation.cancel}>
        {busy ? <Spinner /> : icon && <Icon name={icon} size={14} />}
        {t(armed && confirm ? confirm : label)}
      </button>
      {result === "done" && success && <div className="row-sub" role="status">{t(success)}</div>}
      {result && result !== "done" && <div className="row-sub err-text" role="alert">{err(result.error)}</div>}
    </div>
  );
}
