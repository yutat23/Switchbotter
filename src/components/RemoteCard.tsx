import { useEffect, useState } from "react";
import { loadLocal, saveLocal } from "../api";
import { AC_FANS, AC_MODES, acParam, DEFAULT_AC, irKeys, remoteKindOf, type AcState, type RemoteItem } from "../devices";
import { useI18n, type TFn } from "../i18n";
import { Pill, Segmented, Spinner } from "./Controls";
import { Icon } from "./Icon";

interface Props {
  remote: RemoteItem;
  busy: boolean;
  favorite?: boolean;
  /** 成功したら true を返す */
  onCommand: (command: string, parameter?: unknown, commandType?: string) => Promise<boolean>;
}

/**
 * 赤外線リモコン。赤外線は状態を取得できないため、最後に送った状態をローカルに記憶して表示する。
 */
export function RemoteCard({ remote, busy, favorite, onCommand }: Props) {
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
          <Pill icon="power" tone={ac.on ? "accent" : undefined} disabled={busy} onClick={() => sendAc({ ...ac, on: !ac.on })}>
            {ac.on ? t("ac.stop") : t("ac.run")}
          </Pill>
        </div>
        <Segmented
          options={AC_MODES.map((m) => ({ value: m.value, label: t(m.key) }))}
          value={ac.mode}
          disabled={busy}
          onChange={(mode) => sendAc({ ...ac, mode })}
        />
        <div className="ac-fan">
          <span className="label">{t("ac.fanLabel")}</span>
          <Segmented
            options={AC_FANS.map((f) => ({ value: f.value, label: t(f.key) }))}
            value={ac.fan}
            disabled={busy}
            onChange={(fan) => sendAc({ ...ac, fan })}
          />
        </div>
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
      <header className="tile-head">
        <div className="tile-icon">
          <Icon name="remote" size={20} />
        </div>
        <div className="tile-head-right">
          {busy && <Spinner />}
          {favorite && <Icon name="star" size={12} className="fav-mark" />}
          <span className="badge">{remote.remoteType}</span>
        </div>
      </header>
      <div className="tile-name" title={remote.deviceName}>{remote.deviceName}</div>
      <div className="tile-sub">{remoteSummary(remote, on, ac, t)}</div>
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
