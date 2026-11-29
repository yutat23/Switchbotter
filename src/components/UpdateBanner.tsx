import { useI18n } from "../i18n";
import { dismissUpdate, installUpdate, useUpdater } from "../updater";
import { Spinner } from "./Controls";
import { Icon } from "./Icon";

/** 新しいバージョンがあるときに右下に出す通知 */
export function UpdateBanner() {
  const { t } = useI18n();
  const { state: s, showBanner } = useUpdater();
  if (!showBanner) return null;

  const busy = s.phase === "downloading" || s.phase === "installing";
  const progress = s.phase === "downloading" ? s.progress : null;

  let text = "";
  if (s.phase === "available") text = t("upd.available", { v: s.version });
  else if (s.phase === "downloading")
    text = t("upd.downloading", { p: progress === null ? "" : `${Math.round(progress * 100)}%` });
  else if (s.phase === "installing") text = t("upd.installing");
  else if (s.phase === "error") text = `${t("upd.installFailed")}: ${s.detail}`;

  return (
    <div className={`update-banner${s.phase === "error" ? " error" : ""}`} role="status">
      <div className="update-main">
        <span className="update-icon">{busy ? <Spinner /> : <Icon name="download" size={16} />}</span>
        <span className="update-text">{text}</span>
      </div>
      {s.phase === "downloading" && (
        <div className={`update-progress${progress === null ? " indeterminate" : ""}`}>
          <div style={{ width: progress === null ? undefined : `${progress * 100}%` }} />
        </div>
      )}
      {!busy && (
        <div className="update-actions">
          <button className="pill" onClick={dismissUpdate}>
            {s.phase === "error" ? t("upd.close") : t("upd.later")}
          </button>
          <button className="primary-btn compact" onClick={installUpdate}>
            {s.phase === "error" ? t("upd.retry") : t("upd.install")}
          </button>
        </div>
      )}
    </div>
  );
}
