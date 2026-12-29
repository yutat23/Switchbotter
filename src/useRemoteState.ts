import { useEffect, useState } from "react";
import { isRecord, loadLocal, saveLocal } from "./api";
import {
  AC_FANS, AC_MODES, DEFAULT_AC, THERMOSTAT_TEMP_MAX, THERMOSTAT_TEMP_MIN,
  irKeys, thermostatTargetKey, type AcState,
} from "./devices";

/** ローカルに保存した値もコマンドに使う前に機器の設定範囲を確認する。 */
export function parseAc(value: unknown): AcState {
  if (!isRecord(value) || typeof value.on !== "boolean"
    || typeof value.temp !== "number" || !Number.isInteger(value.temp) || value.temp < 16 || value.temp > 30
    || typeof value.mode !== "number" || !AC_MODES.some(({ value: mode }) => mode === value.mode)
    || typeof value.fan !== "number" || !AC_FANS.some(({ value: fan }) => fan === value.fan)) return DEFAULT_AC;
  return { on: value.on, temp: value.temp, mode: value.mode, fan: value.fan };
}

export function parseTarget(value: unknown) {
  return typeof value === "number" && Number.isInteger(value)
    && value >= THERMOSTAT_TEMP_MIN && value <= THERMOSTAT_TEMP_MAX ? value : null;
}

const parseOn = (v: unknown) => v === true;

/** 送信が成功した値だけを記憶し、もう片方のウィンドウでの変更もすぐに反映する。 */
function useRemembered<T>(key: string, parse: (v: unknown) => T) {
  const [value, setValue] = useState(() => parse(loadLocal(key, null)));
  useEffect(() => {
    const sync = (e: StorageEvent) => {
      if (e.key === key || e.key === null) setValue(parse(loadLocal(key, null)));
    };
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, [key, parse]);
  return [value, (next: T) => {
    setValue(next);
    saveLocal(key, next);
  }] as const;
}

export const useThermostatTarget = (id: string) => useRemembered(thermostatTargetKey(id), parseTarget);

export function useRemoteState(id: string) {
  const keys = irKeys(id);
  const [on, setOn] = useRemembered(keys.on, parseOn);
  const [ac, setAc] = useRemembered(keys.ac, parseAc);
  return { on, setOn, ac, setAc };
}
