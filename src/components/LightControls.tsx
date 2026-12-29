import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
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
  const panelId = useId();
  const close = useCallback(() => setOpen(false), []);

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
                      aria-pressed={active}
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
                      aria-pressed={active}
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
            aria-haspopup={compact ? undefined : "dialog"}
            aria-expanded={open}
            aria-controls={open ? panelId : undefined}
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
        <div id={panelId} className="light-inline-panel" data-no-dnd>
          <LightPickerBody
            caps={caps}
            colorTemp={colorTemp}
            rgb={rgb}
            disabled={disabled}
            onColor={onColor}
            onColorTemp={onColorTemp}
          />
        </div>
      )}

      {open && hasTint && !compact && (
        <LightPopover
          id={panelId}
          anchorRef={triggerRef}
          onClose={close}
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
  id,
  anchorRef,
  onClose,
  caps,
  colorTemp,
  rgb,
  disabled,
  onColor,
  onColorTemp,
}: {
  id: string;
  anchorRef: React.RefObject<HTMLButtonElement | null>;
  onClose: () => void;
  caps: LightCaps;
  colorTemp: number | null;
  rgb: Rgb | null;
  disabled?: boolean;
  onColor: (rgb: Rgb) => void;
  onColorTemp: (kelvin: number) => void;
}) {
  const { t } = useI18n();
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number; ready: boolean }>({ left: 0, top: 0, ready: false });

  useLayoutEffect(() => {
    const anchor = anchorRef.current;
    const el = ref.current;
    if (!anchor || !el) return;
    const place = () => {
      const ar = anchor.getBoundingClientRect();
      const pr = el.getBoundingClientRect();
      const left = Math.max(10, Math.min(ar.right - pr.width, window.innerWidth - pr.width - 10));
      const top = ar.bottom + 6 + pr.height <= window.innerHeight - 10
        ? ar.bottom + 6 : Math.max(10, ar.top - pr.height - 6);
      setPos({ left, top, ready: true });
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(el);
    // Tab で画面外のボタンに移動した直後のスクロールでも、開いたパネルを維持する。
    const onScroll = (event: Event) => {
      if (el.contains(event.target as Node)) return;
      const box = anchor.getBoundingClientRect();
      const view = anchor.closest(".content")?.getBoundingClientRect();
      if (box.bottom <= (view?.top ?? 0) || box.top >= (view?.bottom ?? window.innerHeight)) onClose();
      else place();
    };
    window.addEventListener("resize", place);
    document.addEventListener("scroll", onScroll, true);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", place);
      document.removeEventListener("scroll", onScroll, true);
    };
  }, [anchorRef, onClose]);

  useLayoutEffect(() => {
    if (!pos.ready) return;
    ref.current?.querySelector<HTMLElement>('button:not(:disabled, [tabindex="-1"]), input:enabled')
      ?.focus({ preventScroll: true });
  }, [pos.ready]);

  useEffect(() => {
    const onOutside = (e: Event) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (ref.current?.contains(target) || anchorRef.current?.contains(target)) return;
      onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      onClose();
      anchorRef.current?.focus({ preventScroll: true });
    };
    window.addEventListener("pointerdown", onOutside);
    window.addEventListener("focusin", onOutside);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onOutside);
      window.removeEventListener("focusin", onOutside);
      window.removeEventListener("keydown", onKey);
    };
  }, [anchorRef, onClose]);

  return createPortal(
    <div
      id={id}
      ref={ref}
      role="dialog"
      aria-label={t(caps.color ? "light.color" : "light.temp")}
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
          label={t("light.color")}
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
                  aria-pressed={active}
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
                  aria-pressed={active}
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
                aria-label={t("light.custom")}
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
