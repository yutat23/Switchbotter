import { useEffect, useState } from "react";
import { loadLocal, saveLocal } from "../api";
import { AC_FANS, AC_MODES, acParam, DEFAULT_AC, irKeys, remoteKindOf, type AcState, type RemoteItem } from "../devices";
import { useI18n, type TFn } from "../i18n";
import { Pill, Segmented, Toggle } from "./Controls";
import { TileHeader, type FavoriteProps } from "./TileHeader";

interface Props extends FavoriteProps {
  remote: RemoteItem;
  busy: boolean;
  /** 成功したら true を返す */
  onCommand: (command: string, parameter?: unknown, commandType?: string) => Promise<boolean>;
}

/**
 * 赤外線リモコン。赤外線は状態を取得できないため、最後に送った状態をローカルに記憶して表示する。
 */
export function RemoteCard({ remote, busy, favorite, onFavorite, onCommand }: Props) {
  const { t } = useI18n();
  const kind = remoteKindOf(remote.remoteType);
  const keys = irKeys(remote.deviceId);
  const [on, setOnState] = useState<boolean>(() => loadLocal(keys.on, false));
  const [ac, setAcState] = useState<AcState>(() => loadLocal(keys.ac, DEFAULT_AC));
  const [diyButton, setDiyButton] = useState("");

  // クイックパネルで操作された状態を、ウィンドウに戻ってきたときに反映する
  useEffect(() => {
    const sync = () => {
      setOnState(loadLocal(keys.on, false));
      setAcState(loadLocal(keys.ac, DEFAULT_AC));
    };
    window.addEventListener("focus", sync);
    return () => window.removeEventListener("focus", sync);
  }, [keys.on, keys.ac]);

  const setOn = (v: boolean) => {
    setOnState(v);
    saveLocal(keys.on, v);
  };

  const sendAc = async (next: AcState) => {
    if (await onCommand("setAll", acParam(next))) {
      setAcState(next);
      saveLocal(keys.ac, next);
    }
  };

  const power = async (v: boolean) => {
    if (await onCommand(v ? "turnOn" : "turnOff")) setOn(v);
  };

  const isOn = kind === "ac" ? ac.on : on;
  let controls;

  if (kind === "ac") {
    controls = (
      <>
        <div className="ac-row">
          <div className="stepper">
            <Pill icon="minus" disabled={busy || ac.temp <= 16} onClick={() => sendAc({ ...ac, temp: ac.temp - 1 })} title={t("ac.tempDown")} />
            <span className="stepper-value">{ac.temp}<small>℃</small></span>
            <Pill icon="plus" disabled={busy || ac.temp >= 30} onClick={() => sendAc({ ...ac, temp: ac.temp + 1 })} title={t("ac.tempUp")} />
          </div>
          <label className="ac-fan">
            {t("ac.fanLabel")}
            <select
              value={ac.fan}
              disabled={busy}
              onChange={(e) => sendAc({ ...ac, fan: Number(e.target.value) })}
            >
              {AC_FANS.map((f) => <option key={f.value} value={f.value}>{t(f.key)}</option>)}
            </select>
          </label>
        </div>
        <Segmented
          options={AC_MODES.map((m) => ({ value: m.value, label: t(m.key) }))}
          value={ac.mode}
          disabled={busy}
          onChange={(mode) => sendAc({ ...ac, mode })}
        />
      </>
    );
  } else if (kind === "diy") {
    const send = () => diyButton.trim() && onCommand(diyButton.trim(), "default", "customize");
    controls = (
      <form
        className="diy-row"
        onSubmit={(e) => {
          e.preventDefault();
          send();
        }}
      >
        <input
          className="text-input small"
          placeholder={t("ir.buttonName")}
          value={diyButton}
          onChange={(e) => setDiyButton(e.target.value)}
        />
        <Pill icon="send" disabled={busy || !diyButton.trim()} onClick={send} title={t("ir.send")} />
      </form>
    );
  } else {
    controls = (
      <>
        <div className="btn-row">
          <Pill icon="power" tone={on ? "accent" : undefined} disabled={busy} onClick={() => power(true)}>{t("ir.on")}</Pill>
          <Pill disabled={busy} onClick={() => power(false)}>{t("ir.off")}</Pill>
        </div>
        {kind === "light" && (
          <div className="btn-row">
            <Pill icon="minus" disabled={busy} onClick={() => onCommand("brightnessDown")}>{t("ir.dimmer")}</Pill>
            <Pill icon="plus" disabled={busy} onClick={() => onCommand("brightnessUp")}>{t("ir.brighter")}</Pill>
          </div>
        )}
        {kind === "tv" && (
          <div className="btn-row">
            <span className="label">{t("ir.volume")}</span>
            <Pill icon="minus" disabled={busy} onClick={() => onCommand("volumeSub")} title={t("ir.volDown")} />
            <Pill icon="plus" disabled={busy} onClick={() => onCommand("volumeAdd")} title={t("ir.volUp")} />
            <span className="label">{t("ir.ch")}</span>
            <Pill icon="down" disabled={busy} onClick={() => onCommand("channelSub")} title={t("ir.chDown")} />
            <Pill icon="up" disabled={busy} onClick={() => onCommand("channelAdd")} title={t("ir.chUp")} />
          </div>
        )}
      </>
    );
  }

  return (
    <article className={`tile cat-remote${isOn ? " on" : ""}`}>
      <TileHeader
        name={remote.deviceName}
        type={remote.remoteType}
        icon={kind === "ac" ? (ac.mode === 2 ? "snow" : ac.mode === 5 ? "sun" : "fan") : "remote"}
        sub={remoteSummary(remote, on, ac, t)}
        busy={busy}
        favorite={favorite}
        onFavorite={onFavorite}
      >
        {kind === "ac" ? (
          <Toggle checked={ac.on} disabled={busy} label={t("ac.power", { name: remote.deviceName })}
            onChange={(on) => sendAc({ ...ac, on })} />
        ) : <span className="badge">{remote.remoteType}</span>}
      </TileHeader>
      <div className="tile-controls">{controls}</div>
    </article>
  );
}

export function remoteSummary(remote: RemoteItem, on: boolean, ac: AcState, t: TFn) {
  const kind = remoteKindOf(remote.remoteType);
  if (kind === "ac") {
    const mode = AC_MODES.find((m) => m.value === ac.mode);
    return ac.on ? `${mode ? t(mode.key) : ""} ${ac.temp}℃` : t("ac.stopped");
  }
  if (kind === "diy") return t("ir.custom");
  return on ? t("ir.lastOn") : t("ir.lastOff");
}
