import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import { useI18n } from "../i18n";
import { retrySettings, useUnsavedSettings } from "../storage";
import { Icon, type IconName } from "./Icon";

/** WebKit の mousedown はクリック直前にボタンを blur するため、確認中は自前でフォーカスする。 */
export function focusConfirmation(e: MouseEvent<HTMLButtonElement>) {
  if (e.button !== 0) return;
  e.preventDefault();
  e.currentTarget.focus({ preventScroll: true });
}

/** タイマーがスリープ中に止まっても、押した時点で確認期限を再判定する。 */
export function useConfirmation(duration: number, enabled = true) {
  const [started, setStarted] = useState<number | null>(null);
  const cancel = () => setStarted(null);
  useEffect(() => {
    if (started == null) return;
    if (!enabled) return cancel();
    const timer = setTimeout(cancel, duration);
    const onKey = (e: globalThis.KeyboardEvent) => { if (e.key === "Escape") cancel(); };
    window.addEventListener("blur", cancel);
    window.addEventListener("keydown", onKey);
    document.addEventListener("visibilitychange", cancel);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("blur", cancel);
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("visibilitychange", cancel);
    };
  }, [duration, enabled, started]);
  const confirm = () => {
    if (!enabled || document.hidden) return false;
    const now = Date.now();
    const accepted = started != null && now >= started && now - started < duration;
    setStarted(accepted ? null : now);
    return accepted;
  };
  return { armed: enabled && started != null, cancel, confirm };
}

/** iOS / macOS 風のトグルスイッチ */
export function Toggle({
  checked,
  onChange,
  disabled,
  label,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
  label?: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      className={`toggle${checked ? " on" : ""}`}
      onClick={() => onChange(!checked)}
    >
      <span className="knob" />
    </button>
  );
}

/** 指を離したときに値を確定するスライダー */
export function Slider({
  value,
  label,
  min = 0,
  max = 100,
  step = 1,
  disabled,
  className,
  format,
  onCommit,
}: {
  value: number;
  label: string;
  min?: number;
  max?: number;
  step?: number;
  disabled?: boolean;
  className?: string;
  format: (v: number) => string;
  onCommit: (v: number) => void;
}) {
  const current = Math.min(max, Math.max(min, value));
  const [v, setV] = useState(current);
  const committed = useRef(current);
  const editing = useRef(false);
  const restore = () => {
    editing.current = false;
    setV(current);
    committed.current = current;
  };
  useEffect(() => {
    // 操作中の値を定期更新で飛ばさず、送信失敗時は元の値に戻す。
    if (!editing.current && !disabled) restore();
  }, [current, disabled]);

  const commit = (next: number) => {
    editing.current = false;
    if (!disabled && next !== committed.current) {
      committed.current = next;
      onCommit(next);
    }
  };
  const style = { "--p": `${((v - min) / (max - min)) * 100}%` } as CSSProperties;

  return (
    <div className={`slider-row${className ? ` ${className}` : ""}`}>
      <input
        type="range"
        aria-label={label}
        aria-valuetext={format(v)}
        min={min}
        max={max}
        step={step}
        value={v}
        disabled={disabled}
        style={style}
        onChange={(e) => {
          editing.current = true;
          setV(e.target.valueAsNumber);
        }}
        onPointerUp={(e) => commit(e.currentTarget.valueAsNumber)}
        onPointerCancel={restore}
        onKeyDown={(e) => { if (e.key === "Escape") restore(); }}
        onKeyUp={(e) => { if (editing.current) commit(e.currentTarget.valueAsNumber); }}
        onBlur={() => { if (editing.current) restore(); }}
      />
      <span className="slider-value">{format(v)}</span>
    </div>
  );
}

/** 小さな角丸ボタン */
export function Pill({
  icon,
  children,
  onClick,
  onBlur,
  disabled,
  tone,
  title,
}: {
  icon?: IconName;
  children?: ReactNode;
  onClick: () => void;
  onBlur?: () => void;
  disabled?: boolean;
  tone?: "accent" | "danger";
  title?: string;
}) {
  return (
    <button
      type="button"
      className={`pill${tone ? ` ${tone}` : ""}${children ? "" : " icon-only"}`}
      onClick={onClick}
      onBlur={onBlur}
      onMouseDown={onBlur ? focusConfirmation : undefined}
      onKeyDown={(e) => { if (e.repeat && e.key === "Enter") e.preventDefault(); }}
      disabled={disabled}
      title={title}
    >
      {icon && <Icon name={icon} size={14} />}
      {children}
    </button>
  );
}

export function moveRadio(e: KeyboardEvent<HTMLButtonElement>, i: number, n: number, select: (index: number) => void) {
  const target = e.key === "Home" ? 0 : e.key === "End" ? n - 1 :
    e.key === "ArrowRight" || e.key === "ArrowDown" ? (i + 1) % n :
    e.key === "ArrowLeft" || e.key === "ArrowUp" ? (i + n - 1) % n : -1;
  if (target < 0) return;
  e.preventDefault();
  const next = e.currentTarget.parentElement?.children[target] as HTMLButtonElement;
  next?.focus();
  if (target !== i) select(target);
}

/** セグメントコントロール */
export function Segmented<T extends string | number>({
  label,
  options,
  value,
  onChange,
  disabled,
}: {
  label?: string;
  options: { value: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
  disabled?: boolean;
}) {
  return (
    <div className="segmented" role="radiogroup" aria-label={label}>
      {options.map((o, i) => (
        <button
          key={String(o.value)}
          type="button"
          role="radio"
          tabIndex={o.value === value ? 0 : -1}
          aria-checked={o.value === value}
          className={o.value === value ? "active" : ""}
          disabled={disabled}
          onClick={() => { if (o.value !== value) onChange(o.value); }}
          onKeyDown={(e) => moveRadio(e, i, options.length, (index) => onChange(options[index].value))}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Spinner({ size = 14 }: { size?: number }) {
  return <span className="spinner" style={{ width: size, height: size }} />;
}

export function StorageWarning() {
  const { t } = useI18n();
  const unsaved = useUnsavedSettings();
  if (!unsaved) return null;
  return (
    <div className="refresh-warning storage-warning" role="alert">
      <Icon name="alert" size={16} />
      <span>{t("err.storage")}</span>
      <button className="pill" onClick={retrySettings}>{t("upd.retry")}</button>
    </div>
  );
}
