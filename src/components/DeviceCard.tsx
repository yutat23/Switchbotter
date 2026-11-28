import { useEffect, useState, type ReactNode } from "react";
import type { Status } from "../api";
import { curtainCommand, fmtNum, KIND_ICON, powerPatch, summarize, type DeviceItem } from "../devices";
import { Pill, Slider, Spinner, Toggle } from "./Controls";
import { Icon } from "./Icon";

export interface StatusEntry {
  data?: Status;
  loading?: boolean;
  error?: string;
}

/** コマンド送信。patch は成功時に楽観的に反映するステータス */
export type CommandFn = (
  command: string,
  parameter?: unknown,
  patch?: Status,
  commandType?: string,
) => void;

interface Props {
  device: DeviceItem;
  entry?: StatusEntry;
  busy: boolean;
  favorite?: boolean;
  onCommand: CommandFn;
}

export function DeviceCard({ device, entry, busy, favorite, onCommand }: Props) {
  const s: Status = entry?.data ?? {};
  const cloudOff = device.enableCloudService === false;
  const disabled = busy || cloudOff;
  const sum = summarize(device, s);
  const on = sum.on;

  const setPower = (v: boolean) => onCommand(v ? "turnOn" : "turnOff", "default", powerPatch(s, v));

  let readout: ReactNode = null;
  let controls: ReactNode = null;
  let sub: ReactNode = sum.sub;

  switch (device.kind) {
    case "bot":
      if (!sum.toggleable) {
        controls = (
          <Pill icon="bot" tone="accent" disabled={disabled} onClick={() => onCommand("press")}>
            押す
          </Pill>
        );
      }
      break;
    case "light": {
      const b = typeof s.brightness === "number" ? s.brightness : 100;
      controls = (
        <Slider
          value={b}
          min={1}
          max={100}
          disabled={disabled}
          format={(v) => `${v}%`}
          onCommit={(v) => onCommand("setBrightness", String(v), { brightness: v, power: "on" })}
        />
      );
      break;
    }
    case "curtain":
      controls = <CurtainControls device={device} s={s} disabled={disabled} onCommand={onCommand} />;
      break;
    case "lock":
      controls = <LockButton locked={on} disabled={disabled} onCommand={onCommand} />;
      break;
    case "meter":
      readout = (
        <div className="readout">
          {fmtNum(s.temperature)}
          <small>℃</small>
          <span className="readout-sub">{fmtNum(s.humidity, 0)}%</span>
        </div>
      );
      sub = typeof s.CO2 === "number" ? `CO₂ ${s.CO2} ppm` : "温湿度";
      break;
    case "vacuum": {
      const s1 = device.deviceType.startsWith("Robot Vacuum Cleaner S1");
      controls = (
        <div className="btn-row">
          <Pill
            icon="play"
            disabled={disabled}
            onClick={() =>
              s1 ? onCommand("start") : onCommand("startClean", { action: "sweep", param: { fanLevel: 1, times: 1 } })
            }
          >
            開始
          </Pill>
          <Pill icon="pause" disabled={disabled} onClick={() => onCommand(s1 ? "stop" : "pause")}>
            停止
          </Pill>
          <Pill icon="home" disabled={disabled} onClick={() => onCommand("dock")}>
            ドック
          </Pill>
        </div>
      );
      break;
    }
  }

  if (cloudOff) sub = "クラウドサービスが無効です";
  if (entry?.error) sub = <span className="err">{entry.error}</span>;
  if (!entry?.data && entry?.loading && !cloudOff) sub = <span className="skeleton-line" />;

  const battery = typeof s.battery === "number" ? s.battery : undefined;
  const iconName = device.kind === "lock" && !on && s.lockState ? "unlock" : KIND_ICON[device.kind];

  return (
    <article className={`tile cat-${device.category}${on ? " on" : ""}${sum.warn ? " warn" : ""}${cloudOff ? " dim" : ""}`}>
      <header className="tile-head">
        {sum.toggleable ? (
          <button
            className="tile-icon clickable"
            disabled={disabled}
            title={on ? "オフにする" : "オンにする"}
            onClick={() => setPower(!on)}
          >
            <Icon name={iconName} size={20} />
          </button>
        ) : (
          <div className="tile-icon">
            <Icon name={iconName} size={20} />
          </div>
        )}
        <div className="tile-head-right">
          {(busy || (entry?.loading && entry?.data)) && <Spinner />}
          {favorite && <Icon name="star" size={12} className="fav-mark" />}
          {battery !== undefined && (
            <span className={`battery${battery <= 20 ? " low" : ""}`} title="バッテリー残量">
              {battery}%
            </span>
          )}
          {sum.toggleable && (
            <Toggle checked={on} disabled={disabled} label={`${device.deviceName} の電源`} onChange={setPower} />
          )}
        </div>
      </header>
      {readout}
      <div className="tile-name" title={`${device.deviceName}（${device.deviceType}）`}>
        {device.deviceName}
      </div>
      <div className="tile-sub">{sub}</div>
      {controls && <div className="tile-controls">{controls}</div>}
    </article>
  );
}

function CurtainControls({
  device,
  s,
  disabled,
  onCommand,
}: {
  device: DeviceItem;
  s: Status;
  disabled: boolean;
  onCommand: CommandFn;
}) {
  const type = device.deviceType;
  const move = (open: boolean) => {
    const c = curtainCommand(type, open);
    onCommand(c.command, c.parameter, c.patch);
  };
  const openClose = (
    <div className="btn-row">
      <Pill icon="up" disabled={disabled} onClick={() => move(true)}>開く</Pill>
      {(type === "Curtain" || type === "Curtain3") && (
        <Pill icon="pause" disabled={disabled} onClick={() => onCommand("pause")} title="一時停止" />
      )}
      <Pill icon="down" disabled={disabled} onClick={() => move(false)}>閉じる</Pill>
    </div>
  );
  if (type === "Blind Tilt") return openClose;

  const pos = typeof s.slidePosition === "number" ? s.slidePosition : 0;
  const setPos = (closed: number) =>
    onCommand("setPosition", type === "Roller Shade" ? closed : `0,ff,${closed}`, { slidePosition: closed });
  return (
    <>
      {openClose}
      <Slider value={100 - pos} disabled={disabled} format={(v) => `${v}% 開`} onCommit={(v) => setPos(100 - v)} />
    </>
  );
}

/** 解錠は誤操作防止のため2回押しで実行する */
export function LockButton({
  locked,
  disabled,
  compact,
  onCommand,
}: {
  locked: boolean;
  disabled: boolean;
  compact?: boolean;
  onCommand: CommandFn;
}) {
  const [confirming, setConfirming] = useState(false);
  useEffect(() => {
    if (!confirming) return;
    const t = setTimeout(() => setConfirming(false), 3000);
    return () => clearTimeout(t);
  }, [confirming]);

  if (!locked) {
    return (
      <Pill icon="lock" tone="accent" disabled={disabled} onClick={() => onCommand("lock", "default", { lockState: "locked" })}>
        {compact ? "施錠" : "施錠する"}
      </Pill>
    );
  }
  return (
    <Pill
      icon="unlock"
      tone={confirming ? "danger" : undefined}
      disabled={disabled}
      onClick={() => {
        if (confirming) {
          setConfirming(false);
          onCommand("unlock", "default", { lockState: "unlocked" });
        } else {
          setConfirming(true);
        }
      }}
    >
      {confirming ? (compact ? "もう一度" : "もう一度押して解錠") : compact ? "解錠" : "解錠する"}
    </Pill>
  );
}
