import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  COLOR_PRESETS,
  COLOR_TEMP_MAX,
  COLOR_TEMP_MIN,
  COLOR_TEMP_PRESETS,
  hexToRgb,
  kelvinToRgb,
  rgbToCss,
  rgbToHex,
  type LightCaps,
  type Rgb,
} from "../devices";
import { useI18n } from "../i18n";
import { Pill, Segmented, Slider } from "./Controls";
import { Icon } from "./Icon";

export interface LightControlsProps {
  caps: LightCaps;
  brightness: number;
  colorTemp: number | null;
  rgb: Rgb | null;
  disabled?: boolean;
  /** クイックパネル向けのコンパクト表示（インライン展開） */
  compact?: boolean;
  onBrightness: (v: number) => void;
  onColor: (rgb: Rgb) => void;
  onColorTemp: (kelvin: number) => void;
}

const sameRgb = (a: Rgb | null, b: Rgb) => !!a && Math.abs(a.r - b.r) <= 4 && Math.abs(a.g - b.g) <= 4 && Math.abs(a.b - b.b) <= 4;

/** 照明の明るさ・色温度・RGBカラー操作コントロール（デバイス・グループ共通） */
export function LightControls({
  caps,
  brightness,
  colorTemp,
  rgb,
  disabled,
  compact,
  onBrightness,
  onColor,
  onColorTemp,
}: LightControlsProps) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);

  const hasTint = caps.color || caps.colorTemp;
  const activeSwatch = colorTemp !== null ? kelvinToRgb(colorTemp) : rgb;
  const isTempActive = colorTemp !== null;

  return (
    <>
      <Slider label={t("light.brightness")} value={brightness} min={1} max={100} disabled={disabled} format={(v) => `${v}%`} onCommit={onBrightness} />

      {hasTint && (
        <div className={`light-bar${compact ? " compact" : ""}`} data-no-dnd>
          <div className="light-swatches">
            {caps.colorTemp
              ? COLOR_TEMP_PRESETS.map((p) => {
                  const active = isTempActive && Math.abs((colorTemp ?? 0) - p.kelvin) <= 250;
                  return (
                    <button
                      key={p.kelvin}
                      type="button"
                      className={`swatch${active ? " active" : ""}`}
                      style={{ background: rgbToCss(kelvinToRgb(p.kelvin)) }}
                      disabled={disabled}
                      title={`${t(p.key)} (${p.kelvin}K)`}
                      aria-label={`${t(p.key)} (${p.kelvin}K)`}
                      onClick={() => onColorTemp(p.kelvin)}
                    />
                  );
                })
              : COLOR_PRESETS.slice(0, 4).map((c, i) => {
                  const active = !isTempActive && sameRgb(rgb, c);
                  return (
                    <button
                      key={i}
                      type="button"
                      className={`swatch${active ? " active" : ""}`}
                      style={{ background: rgbToCss(c) }}
                      disabled={disabled}
                      aria-label={rgbToHex(c)}
                      onClick={() => onColor(c)}
                    />
                  );
                })}
          </div>

          <button
            ref={triggerRef}
            type="button"
            className={`light-picker-btn${open ? " open" : ""}`}
            disabled={disabled}
            title={t(caps.color ? "light.color" : "light.temp")}
            onClick={() => setOpen((o) => !o)}
          >
            {activeSwatch ? (
              <span className="swatch-dot" style={{ background: rgbToCss(activeSwatch) }} />
            ) : (
              <Icon name="palette" size={12} />
            )}
            <span>{t(caps.color ? "light.color" : "light.temp")}</span>
          </button>
        </div>
      )}

      {open && hasTint && compact && (
        <div className="light-inline-panel" data-no-dnd>
          <LightPickerBody
            caps={caps}
            colorTemp={colorTemp}
            rgb={rgb}
            disabled={disabled}
            onColor={(c) => {
              onColor(c);
            }}
            onColorTemp={(k) => {
              onColorTemp(k);
            }}
          />
        </div>
      )}

      {open && hasTint && !compact && (
        <LightPopover
          anchorRef={triggerRef}
          onClose={() => setOpen(false)}
          caps={caps}
          colorTemp={colorTemp}
          rgb={rgb}
          disabled={disabled}
          onColor={onColor}
          onColorTemp={onColorTemp}
        />
      )}
    </>
  );
}

function LightPopover({
  anchorRef,
  onClose,
  caps,
  colorTemp,
  rgb,
  disabled,
  onColor,
  onColorTemp,
}: {
  anchorRef: React.RefObject<HTMLButtonElement | null>;
  onClose: () => void;
  caps: LightCaps;
  colorTemp: number | null;
  rgb: Rgb | null;
  disabled?: boolean;
  onColor: (rgb: Rgb) => void;
  onColorTemp: (kelvin: number) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number; ready: boolean }>({ left: 0, top: 0, ready: false });

  useLayoutEffect(() => {
    const anchor = anchorRef.current;
    const el = ref.current;
    if (!anchor || !el) return;
    const ar = anchor.getBoundingClientRect();
    const pr = el.getBoundingClientRect();
    const margin = 10;
    let left = ar.right - pr.width;
    if (left < margin) left = margin;
    if (left + pr.width > window.innerWidth - margin) left = window.innerWidth - pr.width - margin;

    let top = ar.bottom + 6;
    if (top + pr.height > window.innerHeight - margin) {
      top = Math.max(margin, ar.top - pr.height - 6);
    }
    setPos({ left, top, ready: true });
  }, [anchorRef]);

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (ref.current?.contains(target) || anchorRef.current?.contains(target)) return;
      onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    const onScroll = (e: Event) => {
      if (ref.current?.contains(e.target as Node)) return;
      onClose();
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    window.addEventListener("resize", onClose);
    document.addEventListener("scroll", onScroll, true);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", onClose);
      document.removeEventListener("scroll", onScroll, true);
    };
  }, [anchorRef, onClose]);

  return createPortal(
    <div
      ref={ref}
      className="light-popover"
      style={{ left: pos.left, top: pos.top, visibility: pos.ready ? "visible" : "hidden" }}
      data-no-dnd
      onClick={(e) => e.stopPropagation()}
    >
      <LightPickerBody
        caps={caps}
        colorTemp={colorTemp}
        rgb={rgb}
        disabled={disabled}
        onColor={onColor}
        onColorTemp={onColorTemp}
      />
    </div>,
    document.body,
  );
}

function LightPickerBody({
  caps,
  colorTemp,
  rgb,
  disabled,
  onColor,
  onColorTemp,
}: {
  caps: LightCaps;
  colorTemp: number | null;
  rgb: Rgb | null;
  disabled?: boolean;
  onColor: (rgb: Rgb) => void;
  onColorTemp: (kelvin: number) => void;
}) {
  const { t } = useI18n();
  const initialTab: "temp" | "color" =
    caps.color && caps.colorTemp ? (colorTemp === null && rgb ? "color" : "temp") : caps.color ? "color" : "temp";
  const [tab, setTab] = useState<"temp" | "color">(initialTab);
  const [customHex, setCustomHex] = useState<string>(() => (rgb ? rgbToHex(rgb) : "#ff9500"));

  useEffect(() => {
    if (rgb) setCustomHex(rgbToHex(rgb));
  }, [rgb?.r, rgb?.g, rgb?.b]);

  const applyCustom = () => {
    const parsed = hexToRgb(customHex);
    if (parsed) onColor(parsed);
  };

  return (
    <div className="light-picker-body">
      {caps.color && caps.colorTemp && (
        <Segmented
          options={[
            { value: "temp" as const, label: t("light.temp") },
            { value: "color" as const, label: t("light.color") },
          ]}
          value={tab}
          onChange={setTab}
        />
      )}

      {tab === "temp" && caps.colorTemp && (
        <div className="light-section">
          <Slider
            className="temp-slider"
            label={t("light.temp")}
            value={colorTemp ?? 4000}
            min={COLOR_TEMP_MIN}
            max={COLOR_TEMP_MAX}
            step={100}
            disabled={disabled}
            format={(v) => `${v}K`}
            onCommit={onColorTemp}
          />
          <div className="temp-presets">
            {COLOR_TEMP_PRESETS.map((p) => {
              const active = colorTemp !== null && Math.abs(colorTemp - p.kelvin) <= 250;
              return (
                <button
                  key={p.kelvin}
                  type="button"
                  className={`temp-preset${active ? " active" : ""}`}
                  disabled={disabled}
                  onClick={() => onColorTemp(p.kelvin)}
                >
                  <span className="swatch-dot" style={{ background: rgbToCss(kelvinToRgb(p.kelvin)) }} />
                  <span>{t(p.key)}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {tab === "color" && caps.color && (
        <div className="light-section">
          <div className="color-grid">
            {COLOR_PRESETS.map((c, i) => {
              const active = colorTemp === null && sameRgb(rgb, c);
              return (
                <button
                  key={i}
                  type="button"
                  className={`swatch large${active ? " active" : ""}`}
                  style={{ background: rgbToCss(c) }}
                  disabled={disabled}
                  aria-label={rgbToHex(c)}
                  onClick={() => {
                    setCustomHex(rgbToHex(c));
                    onColor(c);
                  }}
                />
              );
            })}
          </div>
          <div className="custom-color-row">
            <label className="color-input-wrap" title={t("light.custom")}>
              <input
                type="color"
                value={customHex}
                disabled={disabled}
                onChange={(e) => setCustomHex(e.target.value)}
              />
              <span className="color-hex">{customHex.toUpperCase()}</span>
            </label>
            <Pill tone="accent" disabled={disabled} onClick={applyCustom}>
              {t("light.apply")}
            </Pill>
          </div>
        </div>
      )}
    </div>
  );
}
