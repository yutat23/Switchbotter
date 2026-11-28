import { useEffect, useState } from "react";
import { loadLocal, saveLocal } from "../api";
import { AC_MODES, acParam, DEFAULT_AC, irKeys, remoteKindOf, type AcState, type RemoteItem } from "../devices";
import { Pill, Segmented, Spinner } from "./Controls";
import { Icon } from "./Icon";

interface Props {
  remote: RemoteItem;
  busy: boolean;
  favorite?: boolean;
  /** 成功したら true を返す */
  onCommand: (command: string, parameter?: unknown, commandType?: string) => Promise<boolean>;
}

const AC_FANS = [
  { value: 1, label: "自動" },
  { value: 2, label: "弱" },
  { value: 3, label: "中" },
  { value: 4, label: "強" },
];

/**
 * 赤外線リモコン。赤外線は状態を取得できないため、最後に送った状態をローカルに記憶して表示する。
 */
export function RemoteCard({ remote, busy, favorite, onCommand }: Props) {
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
            <Pill icon="minus" disabled={busy || ac.temp <= 16} onClick={() => sendAc({ ...ac, temp: ac.temp - 1 })} title="温度を下げる" />
            <span className="stepper-value">{ac.temp}<small>℃</small></span>
            <Pill icon="plus" disabled={busy || ac.temp >= 30} onClick={() => sendAc({ ...ac, temp: ac.temp + 1 })} title="温度を上げる" />
          </div>
          <Pill icon="power" tone={ac.on ? "accent" : undefined} disabled={busy} onClick={() => sendAc({ ...ac, on: !ac.on })}>
            {ac.on ? "停止" : "運転"}
          </Pill>
        </div>
        <Segmented options={AC_MODES} value={ac.mode} disabled={busy} onChange={(mode) => sendAc({ ...ac, mode })} />
        <div className="ac-fan">
          <span className="label">風量</span>
          <Segmented options={AC_FANS} value={ac.fan} disabled={busy} onChange={(fan) => sendAc({ ...ac, fan })} />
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
          placeholder="ボタン名（アプリでの表示名）"
          value={diyButton}
          onChange={(e) => setDiyButton(e.target.value)}
        />
        <Pill icon="send" disabled={busy || !diyButton.trim()} onClick={send} title="送信" />
      </form>
    );
  } else {
    controls = (
      <>
        <div className="btn-row">
          <Pill icon="power" tone={on ? "accent" : undefined} disabled={busy} onClick={() => power(true)}>オン</Pill>
          <Pill disabled={busy} onClick={() => power(false)}>オフ</Pill>
        </div>
        {kind === "light" && (
          <div className="btn-row">
            <Pill icon="minus" disabled={busy} onClick={() => onCommand("brightnessDown")}>暗く</Pill>
            <Pill icon="plus" disabled={busy} onClick={() => onCommand("brightnessUp")}>明るく</Pill>
          </div>
        )}
        {kind === "tv" && (
          <div className="btn-row">
            <span className="label">音量</span>
            <Pill icon="minus" disabled={busy} onClick={() => onCommand("volumeSub")} title="音量を下げる" />
            <Pill icon="plus" disabled={busy} onClick={() => onCommand("volumeAdd")} title="音量を上げる" />
            <span className="label">CH</span>
            <Pill icon="down" disabled={busy} onClick={() => onCommand("channelSub")} title="前のチャンネル" />
            <Pill icon="up" disabled={busy} onClick={() => onCommand("channelAdd")} title="次のチャンネル" />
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
      <div className="tile-sub">{remoteSummary(remote, on, ac)}</div>
      <div className="tile-controls">{controls}</div>
    </article>
  );
}

export function remoteSummary(remote: RemoteItem, on: boolean, ac: AcState) {
  const kind = remoteKindOf(remote.remoteType);
  if (kind === "ac") return ac.on ? `${AC_MODES.find((m) => m.value === ac.mode)?.label} ${ac.temp}℃` : "停止中";
  if (kind === "diy") return "カスタムリモコン";
  return on ? "オン（最後の操作）" : "オフ（最後の操作）";
}
