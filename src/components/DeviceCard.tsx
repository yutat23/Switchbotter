import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import type { Status } from "../api";
import {
  brightnessCommand,
  colorCommand,
  colorTempCommand,
  contrastInk,
  curtainCanPause,
  curtainCommand,
  curtainHasPosition,
  curtainPositionCommand,
  fmtNum,
  KIND_ICON,
  lightCapabilities,
  lightSwatchRgb,
  parseColorTemp,
  parseRgb,
  powerPatch,
  rememberLightMode,
  resolveLightMode,
  rgbToCss,
  summarize,
  viewKey,
  type DeviceItem,
} from "../devices";
import { useI18n } from "../i18n";
import { Pill, Slider, Spinner, Toggle } from "./Controls";
import { Icon } from "./Icon";
import { LightControls } from "./LightControls";

export interface StatusEntry {
  data?: Status;
  loading?: boolean;
  /** Rust から返ったエラー（表示時に翻訳する） */
  error?: unknown;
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
  const { t, err } = useI18n();
  const s: Status = entry?.data ?? {};
  const cloudOff = device.enableCloudService === false;
  const disabled = busy || cloudOff;
  const sum = summarize(device, s, t);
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
            {t("dev.press")}
          </Pill>
        );
      }
      break;
    case "light": {
      const caps = lightCapabilities(device.deviceType);
      const mode = resolveLightMode(device.deviceId, s, caps);
      const b = typeof s.brightness === "number" ? s.brightness : 100;
      controls = (
        <LightControls
          caps={caps}
          brightness={b}
          colorTemp={mode === "temp" ? parseColorTemp(s) : null}
          rgb={caps.color ? parseRgb(s.color) : null}
          disabled={disabled}
          onBrightness={(v) => {
            const c = brightnessCommand(v);
            onCommand(c.command, c.parameter, c.patch);
          }}
          onColor={(rgb) => {
            rememberLightMode(device.deviceId, "color");
            const c = colorCommand(rgb);
            onCommand(c.command, c.parameter, c.patch);
          }}
          onColorTemp={(k) => {
            rememberLightMode(device.deviceId, "temp");
            const c = colorTempCommand(k);
            onCommand(c.command, c.parameter, c.patch);
          }}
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
      sub = typeof s.CO2 === "number" ? `CO₂ ${s.CO2} ppm` : t(viewKey("climate"));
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
            {t("dev.start")}
          </Pill>
          <Pill icon="pause" disabled={disabled} onClick={() => onCommand(s1 ? "stop" : "pause")}>
            {t("dev.stop")}
          </Pill>
          <Pill icon="home" disabled={disabled} onClick={() => onCommand("dock")}>
            {t("dev.dock")}
          </Pill>
        </div>
      );
      break;
    }
  }

  if (cloudOff) sub = t("st.cloudOff");
  if (entry?.error) sub = <span className="err">{err(entry.error)}</span>;
  if (!entry?.data && entry?.loading && !cloudOff) sub = <span className="skeleton-line" />;

  const battery = typeof s.battery === "number" ? s.battery : undefined;
  const iconName = device.kind === "lock" && !on && s.lockState ? "unlock" : KIND_ICON[device.kind];

  let tileStyle: CSSProperties | undefined;
  if (device.kind === "light" && on) {
    const swatch = lightSwatchRgb(device.deviceId, s, lightCapabilities(device.deviceType));
    if (swatch) {
      tileStyle = { "--c": rgbToCss(swatch), "--c-ink": contrastInk(swatch) } as CSSProperties;
    }
  }

  return (
    <article
      className={`tile cat-${device.category}${on ? " on" : ""}${sum.warn ? " warn" : ""}${cloudOff ? " dim" : ""}`}
      style={tileStyle}
    >
      <header className="tile-head">
        {sum.toggleable ? (
          <button
            className="tile-icon clickable"
            disabled={disabled}
            title={on ? t("dev.turnOff") : t("dev.turnOn")}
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
            <span className={`battery${battery <= 20 ? " low" : ""}`} title={t("dev.battery")}>
              {battery}%
            </span>
          )}
          {sum.toggleable && (
            <Toggle checked={on} disabled={disabled} label={t("dev.power", { name: device.deviceName })} onChange={setPower} />
          )}
        </div>
      </header>
      {readout}
      <div className="tile-name" title={`${device.deviceName} (${device.deviceType})`}>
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
  const { t } = useI18n();
  const type = device.deviceType;
  const move = (open: boolean) => {
    const c = curtainCommand(type, open);
    onCommand(c.command, c.parameter, c.patch);
  };
  const openClose = (
    <div className="btn-row">
      <Pill icon="up" disabled={disabled} onClick={() => move(true)}>{t("dev.open")}</Pill>
      {curtainCanPause(type) && (
        <Pill icon="pause" disabled={disabled} onClick={() => onCommand("pause")} title={t("dev.pause")} />
      )}
      <Pill icon="down" disabled={disabled} onClick={() => move(false)}>{t("dev.close")}</Pill>
    </div>
  );
  if (!curtainHasPosition(type)) return openClose;

  const pos = typeof s.slidePosition === "number" ? s.slidePosition : 0;
  const setOpen = (open: number) => {
    const c = curtainPositionCommand(type, open);
    onCommand(c.command, c.parameter, c.patch);
  };
  return (
    <>
      {openClose}
      <Slider
        value={100 - pos}
        disabled={disabled}
        format={(v) => t("st.percentOpen", { n: v })}
        onCommit={setOpen}
      />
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
  const { t } = useI18n();
  const [confirming, setConfirming] = useState(false);
  useEffect(() => {
    if (!confirming) return;
    const timer = setTimeout(() => setConfirming(false), 3000);
    return () => clearTimeout(timer);
  }, [confirming]);

  if (!locked) {
    return (
      <Pill icon="lock" tone="accent" disabled={disabled} onClick={() => onCommand("lock", "default", { lockState: "locked" })}>
        {compact ? t("dev.lockShort") : t("dev.lock")}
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
      {confirming
        ? t(compact ? "dev.confirmShort" : "dev.confirmUnlock")
        : t(compact ? "dev.unlockShort" : "dev.unlock")}
    </Pill>
  );
}
