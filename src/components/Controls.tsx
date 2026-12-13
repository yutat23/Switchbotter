import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Icon, type IconName } from "./Icon";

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
  const [v, setV] = useState(value);
  const committed = useRef(value);
  useEffect(() => {
    setV(value);
    committed.current = value;
  }, [value]);

  const commit = () => {
    if (v !== committed.current) {
      committed.current = v;
      onCommit(v);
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
        onChange={(e) => setV(Number(e.target.value))}
        onPointerUp={commit}
        onKeyUp={commit}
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
  disabled,
  tone,
  title,
}: {
  icon?: IconName;
  children?: ReactNode;
  onClick: () => void;
  disabled?: boolean;
  tone?: "accent" | "danger";
  title?: string;
}) {
  return (
    <button
      type="button"
      className={`pill${tone ? ` ${tone}` : ""}${children ? "" : " icon-only"}`}
      onClick={onClick}
      disabled={disabled}
      title={title}
    >
      {icon && <Icon name={icon} size={14} />}
      {children}
    </button>
  );
}

/** セグメントコントロール */
export function Segmented<T extends string | number>({
  options,
  value,
  onChange,
  disabled,
}: {
  options: { value: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
  disabled?: boolean;
}) {
  return (
    <div className="segmented" role="radiogroup">
      {options.map((o) => (
        <button
          key={String(o.value)}
          type="button"
          role="radio"
          aria-checked={o.value === value}
          className={o.value === value ? "active" : ""}
          disabled={disabled}
          onClick={() => onChange(o.value)}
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
