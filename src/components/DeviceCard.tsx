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
  isLowBattery,
  KIND_ICON,
  lightCapabilities,
  lightSwatchRgb,
  parseColorTemp,
  parseRgb,
  plugWatts,
  powerPatch,
  rememberLightMode,
  resolveLightMode,
  rgbToCss,
  summarize,
  THERMOSTAT_MODES,
  viewKey,
  type DeviceItem,
  type StatusEntry,
} from "../devices";
import { useI18n } from "../i18n";
import { Pill, Slider, Toggle } from "./Controls";
import { Icon } from "./Icon";
import { LightControls } from "./LightControls";
import { ThermostatControls } from "./ThermostatControls";
import { TileHeader, type FavoriteProps } from "./TileHeader";

/** コマンド送信。成功したら true を返す。patch は成功時に楽観的に反映するステータス */
export type CommandFn = (
  command: string,
  parameter?: unknown,
  patch?: Status,
  commandType?: string,
) => Promise<boolean>;

interface Props extends FavoriteProps {
  device: DeviceItem;
  entry?: StatusEntry;
  busy: boolean;
  onRetry: () => void;
  onCommand: CommandFn;
  /** 温湿度の履歴を開く */
  onHistory: () => void;
}

export function DeviceCard({ device, entry, busy, favorite, onFavorite, onRetry, onCommand, onHistory }: Props) {
  const { t, err } = useI18n();
  const s: Status = entry?.data ?? {};
  const cloudOff = device.enableCloudService === false;
  const disabled = busy || cloudOff || (!entry?.data && !!entry?.loading);
  const sum = summarize(device, s, t);
  const failed = entry?.error != null;
  const on = sum.on && !failed && !!entry?.data && !cloudOff;

  const setPower = (v: boolean) => onCommand(v ? "turnOn" : "turnOff", "default", powerPatch(device, s, v));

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
    case "plug": {
      const watts = plugWatts(s);
      if (watts !== undefined && on) {
        sub = t("st.on");
        readout = (
          <div className="readout power-readout">
            <Icon name="bolt" size={21} />
            {fmtNum(watts)}<small>W</small>
          </div>
        );
      } else if (watts !== undefined) sub = t("st.off");
      break;
    }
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
        <HistoryButton onClick={onHistory}>
          {fmtNum(s.temperature)}
          <small>℃</small>
          <span className="readout-sub"><Icon name="drop" size={16} />{fmtNum(s.humidity, 0)}%</span>
        </HistoryButton>
      );
      sub = typeof s.CO2 === "number" ? `CO₂ ${s.CO2} ppm` : t(viewKey("climate"));
      break;
    case "thermostat": {
      const mode = THERMOSTAT_MODES.find((m) => m.value === s.mode);
      sub = t(mode ? mode.key : sum.on ? "st.on" : "st.off");
      readout = <HistoryButton onClick={onHistory}>{fmtNum(s.temperature)}<small>℃</small></HistoryButton>;
      controls = <ThermostatControls deviceId={device.deviceId} s={s} disabled={disabled} onCommand={onCommand} />;
      break;
    }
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

  if (cloudOff || failed || (!entry?.data && entry?.loading)) {
    readout = null;
    if (cloudOff) sub = t("st.cloudOff");
    else if (failed) {
      sub = <span className="err">{err(entry.error)}</span>;
      controls = (
        <Pill icon="refresh" onClick={onRetry} disabled={entry.loading}>{t("upd.retry")}</Pill>
      );
    } else sub = <span className="skeleton-line" />;
  }

  const battery = typeof s.battery === "number" ? s.battery : undefined;
  const iconName = device.kind === "lock" && !failed && !on && s.lockState ? "unlock" : KIND_ICON[device.kind];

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
      <TileHeader
        name={device.deviceName}
        type={device.deviceType}
        icon={iconName}
        sub={sub}
        on={on}
        busy={busy || (entry?.loading && !!entry.data)}
        favorite={favorite}
        onFavorite={onFavorite}
        disabled={disabled}
        onToggle={sum.toggleable && !failed ? () => setPower(!on) : undefined}
      >
        {battery !== undefined && (
          <span className={`battery${isLowBattery(s) ? " low" : ""}`} title={t("dev.battery")}>
            <Icon name="battery" size={15} />{battery}%
          </span>
        )}
        {sum.toggleable && !failed && (
          <Toggle checked={on} disabled={disabled} label={t("dev.power", { name: device.deviceName })} onChange={setPower} />
        )}
      </TileHeader>
      {readout}
      {controls && <div className="tile-controls">{controls}</div>}
    </article>
  );
}

/** 現在の温度の表示。押すと履歴を開く */
function HistoryButton({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  const { t } = useI18n();
  return (
    <button type="button" className="readout readout-btn" title={t("hist.open")} onClick={onClick}>
      {children}
      <span className="readout-chart"><Icon name="chart" size={16} /></span>
    </button>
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
        label={t("dev.position")}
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
