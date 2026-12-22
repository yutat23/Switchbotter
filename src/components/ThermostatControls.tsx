import { useEffect, useState } from "react";
import { loadLocal, saveLocal, type Status } from "../api";
import {
  THERMOSTAT_MANUAL,
  THERMOSTAT_MODES,
  THERMOSTAT_OFF,
  THERMOSTAT_TEMP_MAX,
  THERMOSTAT_TEMP_MIN,
  thermostatModeCommand,
  thermostatTargetKey,
  thermostatTempCommand,
} from "../devices";
import { useI18n } from "../i18n";
import { Pill } from "./Controls";
import type { CommandFn } from "./DeviceCard";

/**
 * ラジエーターサーモスタットのモードと設定温度。
 * API は設定温度を返さないため、最後に送った値をローカルに記憶して表示する。
 */
export function ThermostatControls({ deviceId, s, disabled, onCommand }: {
  deviceId: string;
  s: Status;
  disabled: boolean;
  onCommand: CommandFn;
}) {
  const { t } = useI18n();
  const key = thermostatTargetKey(deviceId);
  const [target, setTarget] = useState<number | null>(() => loadLocal<number | null>(key, null));

  // もう一方のウィンドウ（クイックパネル）で変えた設定温度を反映する
  useEffect(() => {
    const sync = () => setTarget(loadLocal<number | null>(key, null));
    window.addEventListener("focus", sync);
    return () => window.removeEventListener("focus", sync);
  }, [key]);

  const clamp = (n: number) => Math.min(THERMOSTAT_TEMP_MAX, Math.max(THERMOSTAT_TEMP_MIN, n));
  // まだ一度も送っていなければ、現在の温度を基準に上げ下げする
  const base = target ?? clamp(typeof s.temperature === "number" ? Math.round(s.temperature) : 20);

  const step = async (delta: number) => {
    const next = clamp(base + delta);
    const c = thermostatTempCommand(next);
    if (await onCommand(c.command, c.parameter)) {
      setTarget(next);
      saveLocal(key, next);
    }
  };

  const mode = typeof s.mode === "number" && s.mode !== THERMOSTAT_OFF ? s.mode : "";

  return (
    <div className="ac-row">
      <label className="ac-fan">
        {t("th.mode")}
        <select
          value={mode}
          disabled={disabled}
          onChange={(e) => {
            const c = thermostatModeCommand(Number(e.target.value));
            onCommand(c.command, c.parameter, c.patch);
          }}
        >
          <option value="" disabled hidden>{s.mode === THERMOSTAT_OFF ? t("st.off") : "—"}</option>
          {THERMOSTAT_MODES.map((m) => <option key={m.value} value={m.value}>{t(m.key)}</option>)}
        </select>
      </label>
      {/* 設定温度は手動モード用のコマンドなので、手動のときだけ出す */}
      {s.mode === THERMOSTAT_MANUAL && (
        <div className="stepper" title={t("th.targetHint")}>
          <Pill icon="minus" disabled={disabled || base <= THERMOSTAT_TEMP_MIN} onClick={() => step(-1)} title={t("ac.tempDown")} />
          <span className="stepper-value">{target ?? "--"}<small>℃</small></span>
          <Pill icon="plus" disabled={disabled || base >= THERMOSTAT_TEMP_MAX} onClick={() => step(1)} title={t("ac.tempUp")} />
        </div>
      )}
    </div>
  );
}
