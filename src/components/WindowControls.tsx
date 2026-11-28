import { getCurrentWindow } from "@tauri-apps/api/window";
import { isMac } from "../api";
import { useI18n } from "../i18n";

/**
 * macOS 風の信号機ボタン（Windows / Linux 用）。
 * macOS ではネイティブのボタンが表示されるので、その分の余白だけ確保する。
 */
export function WindowControls() {
  const { t } = useI18n();
  if (isMac) return <div className="traffic-spacer" data-tauri-drag-region />;
  // 描画時ではなくクリック時に取得する（Tauri 外でも描画できるように）
  const w = {
    close: () => getCurrentWindow().close(),
    minimize: () => getCurrentWindow().minimize(),
    toggleMaximize: () => getCurrentWindow().toggleMaximize(),
  };
  return (
    <div className="traffic" data-tauri-drag-region>
      <button className="tl tl-close" aria-label={t("wc.close")} onClick={() => w.close()}>
        <svg viewBox="0 0 12 12"><path d="M3.5 3.5l5 5M8.5 3.5l-5 5" /></svg>
      </button>
      <button className="tl tl-min" aria-label={t("wc.minimize")} onClick={() => w.minimize()}>
        <svg viewBox="0 0 12 12"><path d="M3 6h6" /></svg>
      </button>
      <button className="tl tl-max" aria-label={t("wc.maximize")} onClick={() => w.toggleMaximize()}>
        <svg viewBox="0 0 12 12"><path d="M3.5 8.5V4.8L7.2 8.5zM8.5 3.5v3.7L4.8 3.5z" /></svg>
      </button>
    </div>
  );
}
