import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import type { Status } from "../api";
import {
  ambientLight,
  brightnessCommand,
  colorCommand,
  colorTempCommand,
  contrastInk,
  curtainCanPause,
  curtainCommand,
  curtainHasPosition,
  curtainPositionCommand,
  fmtNum,
  hasStatus,
  isDualRelay,
  isLowBattery,
  KIND_ICON,
  lightCapabilities,
  lightSwatchRgb,
  parseColorTemp,
  parseRgb,
  plugWatts,
  powerPatch,
  relayCommand,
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
  /** 環境の履歴を開く */
  onHistory: () => void;
}

export function DeviceCard({ device, entry, busy, favorite, onFavorite, onRetry, onCommand, onHistory }: Props) {
  const { t, err } = useI18n();
  const s: Status = entry?.data ?? {};
  const cloudOff = device.enableCloudService === false;
  const waiting = hasStatus(device) && (!entry?.data || !!entry.confirming);
  const disabled = busy || cloudOff || waiting;
  const sum = summarize(device, s, t);
  const failed = entry?.error != null;
  const on = sum.on && !failed && !waiting && !!entry?.data && !cloudOff;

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
      if (isDualRelay(device)) {
        controls = <RelayControls device={device} s={s} disabled={disabled} onCommand={onCommand} />;
        break;
      }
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
            const c = colorCommand(rgb);
            onCommand(c.command, c.parameter, c.patch);
          }}
          onColorTemp={(k) => {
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
      controls = s.lockState === "locked" || s.lockState === "unlocked"
        ? <LockButton locked={on} disabled={disabled} onCommand={onCommand} />
        : <Pill icon="refresh" onClick={onRetry} disabled={disabled || entry?.loading}>{t("menu.refresh")}</Pill>;
      break;
    case "sensor": {
      const light = ambientLight(device, s);
      if (light) {
        readout = <HistoryButton device={device} onClick={onHistory}><Icon name="sun" /> {light}</HistoryButton>;
        sub = t(s.detected ? "st.present" : "st.absent");
      }
      break;
    }
    case "meter": {
      const light = ambientLight(device, s);
      const hasTemp = Number.isFinite(s.temperature);
      const hasHumidity = Number.isFinite(s.humidity);
      const co2 = Number.isFinite(s.CO2) ? `CO₂ ${s.CO2} ppm` : null;
      const extra = light ? `${t("hist.light")} ${light}` : co2;
      readout = (
        <HistoryButton device={device} onClick={onHistory}>
          {hasTemp && <>{fmtNum(s.temperature)}<small>℃</small></>}
          {hasHumidity && <span className={hasTemp ? "readout-sub" : undefined}>
            <Icon name="drop" size={16} />{fmtNum(s.humidity, 0)}%
          </span>}
          {!hasTemp && !hasHumidity && (light || co2)}
        </HistoryButton>
      );
      sub = hasTemp || hasHumidity ? extra ?? t(viewKey("climate")) : t(light ? "hist.light" : "hist.co2");
      break;
    }
    case "thermostat": {
      const mode = THERMOSTAT_MODES.find((m) => m.value === s.mode);
      sub = t(mode ? mode.key : sum.on ? "st.on" : "st.off");
      if (Number.isFinite(s.temperature)) {
        readout = <HistoryButton device={device} onClick={onHistory}>{fmtNum(s.temperature)}<small>℃</small></HistoryButton>;
      }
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

  if (cloudOff || failed || waiting) {
    readout = null;
    controls = null;
    if (cloudOff) sub = t("st.cloudOff");
    else if (entry?.confirming) sub = t("st.confirming");
    else if (failed) {
      sub = <span className="err">{err(entry.error)}</span>;
      controls = (
        <Pill icon="refresh" onClick={onRetry} disabled={entry.loading}>{t("upd.retry")}</Pill>
      );
    } else sub = <span className="skeleton-line" />;
  }

  const battery = typeof s.battery === "number" ? s.battery : undefined;
  const iconName = device.kind === "lock" && !waiting && s.lockState === "unlocked" ? "unlock" : KIND_ICON[device.kind];

  let tileStyle: CSSProperties | undefined;
  if (device.kind === "light" && on) {
    const swatch = lightSwatchRgb(device.deviceId, s, lightCapabilities(device.deviceType));
    if (swatch) {
      tileStyle = { "--c": rgbToCss(swatch), "--c-ink": contrastInk(swatch) } as CSSProperties;
    }
  }

  return (
    <article
      className={`tile cat-${device.category}${on ? " on" : ""}${failed || (sum.warn && !waiting && !cloudOff) ? " warn" : ""}${cloudOff ? " dim" : ""}`}
      style={tileStyle}
    >
      <TileHeader
        name={device.deviceName}
        type={device.deviceType}
        icon={iconName}
        sub={sub}
        on={on}
        busy={busy || entry?.confirming || (entry?.loading && !!entry.data)}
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

/** 現在の測定値の表示。押すと履歴を開く */
function HistoryButton({ device, onClick, children }: { device: DeviceItem; onClick: () => void; children: ReactNode }) {
  const { t } = useI18n();
  return (
    <button type="button" className="readout readout-btn" title={t("hist.open")} onClick={onClick}>
      <span className="sr-only">{device.deviceName} · {t("hist.open")} · </span>
      {children}
      <span className="readout-chart"><Icon name="chart" size={16} /></span>
    </button>
  );
}

export function RelayControls({ device, s, disabled, onCommand }: {
  device: DeviceItem; s: Status; disabled: boolean; onCommand: CommandFn;
}) {
  const { t } = useI18n();
  return (
    <div className="relay-channels">
      {([1, 2] as const).map((n) => {
        const on = s[`switch${n}Status`] === 1;
        const watts = s[`switch${n}Power`];
        const label = t("dev.channel", { n });
        return (
          <div key={n}>
            <span>{label}</span>
            <small>{Number.isFinite(watts) ? `${fmtNum(watts)} W` : t(on ? "st.on" : "st.off")}</small>
            <Toggle label={`${device.deviceName} · ${label}`} checked={on} disabled={disabled} onChange={(v) => {
              const c = relayCommand(n, v);
              onCommand(c.command, c.parameter, c.patch);
            }} />
          </div>
        );
      })}
    </div>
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
    const cancel = () => setConfirming(false);
    if (!locked || disabled) return cancel();
    const timer = setTimeout(cancel, 3000);
    window.addEventListener("blur", cancel);
    document.addEventListener("visibilitychange", cancel);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("blur", cancel);
      document.removeEventListener("visibilitychange", cancel);
    };
  }, [confirming, locked, disabled]);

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
      onBlur={() => setConfirming(false)}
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
