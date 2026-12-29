import { useEffect, useState, type ReactNode } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { inTauri, isMac } from "../api";
import { useI18n } from "../i18n";
import { sideOf, useWcStyle, type WcStyle } from "../windowControls";

type Kind = "close" | "min" | "max";

/**
 * ウィンドウボタン。スタイルに応じて左（サイドバー上部）か右（ツールバー右端）に置く。
 * placement と選択中のスタイルの側が一致したときだけボタンを描画する。
 * macOS ではネイティブのボタンを使うので、左側の余白だけ確保する。
 */
export function WindowControls({ placement }: { placement: "left" | "right" }) {
  const style = useWcStyle();
  const active = !isMac && sideOf(style) === placement;
  const [focused, setFocused] = useState(() => document.hasFocus());
  const [maximized, setMaximized] = useState(false);

  // 非アクティブなウィンドウではボタンを淡く表示する
  useEffect(() => {
    if (!active) return;
    setFocused(document.hasFocus());
    const on = () => setFocused(true);
    const off = () => setFocused(false);
    window.addEventListener("focus", on);
    window.addEventListener("blur", off);
    return () => {
      window.removeEventListener("focus", on);
      window.removeEventListener("blur", off);
    };
  }, [active]);

  // 最大化状態（Windows スタイルの「元に戻す」アイコン用）
  useEffect(() => {
    if (!active || !inTauri) return;
    const w = getCurrentWindow();
    let unlisten: (() => void) | undefined;
    let disposed = false;
    const update = () => w.isMaximized().then(setMaximized).catch(() => {});
    update();
    w.onResized(update).then((f) => (disposed ? f() : (unlisten = f)));
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [active]);

  const spacer = placement === "left" ? <div className="traffic-spacer" data-tauri-drag-region /> : null;
  if (!active) return spacer;

  // 描画時ではなくクリック時に取得する（Tauri 外でも描画できるように）
  const actions: Record<Kind, () => void> = {
    close: () => getCurrentWindow().close(),
    min: () => getCurrentWindow().minimize(),
    max: () => getCurrentWindow().toggleMaximize(),
  };
  return <ControlsView style={style} focused={focused} maximized={maximized} actions={actions} />;
}

// ---------- 各スタイルのアイコン ----------

const svg = (viewBox: string, d: string, extra?: ReactNode) => (
  <svg viewBox={viewBox} aria-hidden="true">
    <path d={d} />
    {extra}
  </svg>
);

const GLYPHS = {
  mac: {
    close: svg("0 0 12 12", "M3.5 3.5l5 5M8.5 3.5l-5 5"),
    min: svg("0 0 12 12", "M3 6h6"),
    max: svg("0 0 12 12", "M3.5 8.5V4.8L7.2 8.5zM8.5 3.5v3.7L4.8 3.5z"),
    restore: svg("0 0 12 12", "M3.5 8.5V4.8L7.2 8.5zM8.5 3.5v3.7L4.8 3.5z"),
  },
  windows: {
    close: svg("0 0 10 10", "M.5.5l9 9M9.5.5l-9 9"),
    min: svg("0 0 10 10", "M0 5h10"),
    max: svg("0 0 10 10", "M.5.5h9v9h-9z"),
    restore: svg("0 0 10 10", "M2.5 2.5V.5h7v7h-2M.5 2.5h7v7h-7z"),
  },
  gnome: {
    close: svg("0 0 16 16", "M5 5l6 6M11 5l-6 6"),
    min: svg("0 0 16 16", "M4.5 11h7"),
    max: svg("0 0 16 16", "M4.5 4.5h7v7h-7z"),
    restore: svg("0 0 16 16", "M6 6h5v5H6z"),
  },
  original: {
    close: svg("0 0 16 16", "M5 5l6 6M11 5l-6 6"),
    min: svg("0 0 16 16", "M4.5 8h7"),
    max: svg("0 0 16 16", "M9.5 3.5h3v3M6.5 12.5h-3v-3M12.5 3.5L9 7M3.5 12.5L7 9"),
    restore: svg("0 0 16 16", "M9 3.5V7h3.5M7 12.5V9H3.5M12.5 3.5L9 7M3.5 12.5L7 9"),
  },
};

/** ボタンの見た目。preview のときは操作できない見本として描画する */
export function ControlsView({
  style,
  focused = true,
  maximized = false,
  actions,
  preview,
}: {
  style: WcStyle;
  focused?: boolean;
  maximized?: boolean;
  actions?: Record<Kind, () => void>;
  preview?: boolean;
}) {
  const { t } = useI18n();
  const glyphs = GLYPHS[style === "graphite" ? "mac" : style];
  const labels: Record<Kind, string> = {
    close: t("wc.close"),
    min: t("wc.minimize"),
    max: maximized && style === "windows" ? t("wc.restore") : t("wc.maximize"),
  };
  const button = (kind: Kind) => {
    const glyph = kind === "max" && maximized ? glyphs.restore : glyphs[kind];
    if (preview) {
      return (
        <span key={kind} className={`wcb wcb-${kind}`}>
          {glyph}
        </span>
      );
    }
    return (
      <button
        key={kind}
        type="button"
        className={`wcb wcb-${kind}`}
        disabled={!inTauri}
        aria-label={labels[kind]}
        title={style === "mac" || style === "graphite" ? undefined : labels[kind]}
        onClick={actions?.[kind]}
      >
        {glyph}
      </button>
    );
  };
  // macOS 系は 閉じる→最小化→最大化、それ以外は 最小化→最大化→閉じる の順
  const order: Kind[] = style === "mac" || style === "graphite" ? ["close", "min", "max"] : ["min", "max", "close"];
  return (
    <div
      className={`wc wc-${style}${focused ? "" : " inactive"}${preview ? " preview" : ""}`}
      data-tauri-drag-region={preview ? undefined : true}
    >
      {order.map(button)}
    </div>
  );
}
