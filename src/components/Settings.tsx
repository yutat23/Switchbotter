import { useEffect, useState } from "react";
import { api, isMac } from "../api";
import { LANGS, useI18n, type LangSetting } from "../i18n";
import { APP_VERSION, checkForUpdate, installUpdate, setAutoCheck, useUpdater } from "../updater";
import { setWcStyle, useWcStyle, WC_STYLES } from "../windowControls";
import { Segmented, Spinner, Toggle } from "./Controls";
import { Icon } from "./Icon";
import { ControlsView } from "./WindowControls";

interface Props {
  open: boolean;
  interval: number;
  statusDeviceCount: number;
  historyDeviceCount: number;
  historyBackground: boolean;
  onHistoryBackgroundChange: (v: boolean) => void;
  onClearHistory: () => void;
  hiddenItems: { id: string; name: string }[];
  onIntervalChange: (min: number) => void;
  onUnhide: (id: string) => void;
  onResetOrder: () => void;
  onLogout: () => void;
  onClose: () => void;
}

const INTERVALS = [0, 1, 5, 15, 30];

/** macOS のシート風の設定ダイアログ */
export function Settings({
  open,
  interval,
  statusDeviceCount,
  historyDeviceCount,
  historyBackground,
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
  const { state: upd, autoCheck } = useUpdater();
  const [confirmLogout, setConfirmLogout] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [autostart, setAutostart] = useState<boolean | null>(null);
  const [autostartError, setAutostartError] = useState("");

  useEffect(() => {
    if (!open) {
      setConfirmLogout(false);
      setConfirmClear(false);
      return;
    }
    api.getAutostart().then(setAutostart).catch(() => setAutostart(null));
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;
  const perDay = interval ? Math.round((1440 / interval) * statusDeviceCount) : 0;
  const tray = t(isMac ? "common.trayMac" : "common.trayWin");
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
    setAutostartError("");
    try {
      await api.setAutostart(v);
      setAutostart(v);
    } catch (e) {
      setAutostartError(err(e));
    }
  };

  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet" role="dialog" aria-label={t("set.title")} onClick={(e) => e.stopPropagation()}>
        <h2>{t("set.title")}</h2>

        <section className="group">
          <div className="group-row">
            <div>
              <div className="row-title">{t("set.language")}</div>
              <div className="row-sub">{t("set.languageSub")}</div>
            </div>
            <select className="select" value={setting} onChange={(e) => setSetting(e.target.value as LangSetting)}>
              <option value="system">{t("set.langSystem")}</option>
              {LANGS.map((l) => (
                <option key={l.code} value={l.code}>
                  {l.label}
                </option>
              ))}
            </select>
          </div>
          {/* macOS ではネイティブのボタンを使うため、選択肢は Windows / Linux のみ */}
          {!isMac && (
            <div className="group-row column">
              <div>
                <div className="row-title">{t("set.wc")}</div>
                <div className="row-sub">{t("set.wcSub")}</div>
              </div>
              <div className="wc-picker" role="radiogroup">
                {WC_STYLES.map((s) => (
                  <button
                    key={s.id}
                    role="radio"
                    aria-checked={wcStyle === s.id}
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
              options={INTERVALS.map((v) => ({ value: v, label: v ? t("set.min", { n: v }) : t("set.off") }))}
              value={interval}
              onChange={onIntervalChange}
            />
          </div>
          {perDay > 8000 && <div className="group-row warn">{t("set.refreshWarn")}</div>}
        </section>

        <section className="group">
          <div className="group-row">
            <div>
              <div className="row-title">{t("set.history")}</div>
              <div className="row-sub">{t("set.historySub", { n: (historyDeviceCount * 144).toLocaleString(lang) })}</div>
            </div>
            <Toggle checked={historyBackground} onChange={onHistoryBackgroundChange} label={t("set.history")} />
          </div>
          <div className="group-row">
            <div>
              <div className="row-title">{t("set.historyData")}</div>
              <div className="row-sub">{t("set.historyDataSub")}</div>
            </div>
            <button
              className={`pill ${confirmClear ? "danger" : ""}`}
              onClick={() => {
                if (confirmClear) onClearHistory();
                setConfirmClear(!confirmClear);
              }}
            >
              <Icon name="trash" size={14} />
              {t(confirmClear ? "set.historyClearConfirm" : "set.historyClear")}
            </button>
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
            <Toggle checked={!!autostart} disabled={autostart === null} onChange={changeAutostart} label={t("set.autostart")} />
          </div>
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
            <button className="pill" onClick={onResetOrder}>
              {t("set.reset")}
            </button>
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
            <button
              className={`pill ${confirmLogout ? "danger" : ""}`}
              onClick={() => (confirmLogout ? onLogout() : setConfirmLogout(true))}
            >
              <Icon name="logout" size={14} />
              {confirmLogout ? t("set.logoutConfirm") : t("set.logout")}
            </button>
          </div>
        </section>

        <div className="sheet-footer">
          <span className="muted">
            Switchbotter {APP_VERSION} · {t("set.keys", { r: `${mod}R`, f: `${mod}F`, s: `${mod},` })}
          </span>
          <button className="primary-btn compact" onClick={onClose}>{t("set.done")}</button>
        </div>
      </div>
    </div>
  );
}
