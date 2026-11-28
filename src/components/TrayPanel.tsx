import { useCallback, useEffect, useState, type ReactNode } from "react";
import { emit, listen } from "@tauri-apps/api/event";
import {
  api,
  errorMessage,
  inTauri,
  isMac,
  loadLocal,
  saveLocal,
  type DeviceCommandEvent,
  type DeviceList,
  type Scene,
  type Status,
} from "../api";
import {
  acParam,
  curtainCommand,
  DEFAULT_AC,
  fmtNum,
  hasStatus,
  irKeys,
  KIND_ICON,
  powerPatch,
  remoteKindOf,
  summarize,
  toDeviceItem,
  toRemoteItem,
  type AcState,
  type DeviceItem,
  type RemoteItem,
} from "../devices";
import { CACHE, loadPrefs, sortByOrder, type StatusCache } from "../prefs";
import { Pill, Spinner, Toggle } from "./Controls";
import { LockButton } from "./DeviceCard";
import { Icon } from "./Icon";
import { remoteSummary } from "./RemoteCard";

/** 状態のキャッシュがこれより古ければ、パネルを開いたときに取り直す */
const STALE_MS = 2 * 60_000;

/** タスクトレイ（メニューバー）から開くクイックパネル */
export function TrayPanel() {
  const [list, setList] = useState<DeviceList | null>(() => loadLocal(CACHE.list, null));
  const [scenes, setScenes] = useState<Scene[]>(() => loadLocal(CACHE.scenes, []));
  const [statuses, setStatuses] = useState<Record<string, Status>>(() => loadLocal<StatusCache>(CACHE.statuses, { at: 0, data: {} }).data);
  const [prefs, setPrefs] = useState(loadPrefs);
  const [busy, setBusy] = useState<Record<string, boolean>>({});
  const [refreshing, setRefreshing] = useState(false);
  const [needsSetup, setNeedsSetup] = useState(false);
  const [message, setMessage] = useState<{ text: string; tone: "error" | "info" } | null>(null);

  const flash = (text: string, tone: "error" | "info" = "error") => {
    setMessage({ text, tone });
    setTimeout(() => setMessage((m) => (m?.text === text ? null : m)), 4000);
  };

  /** お気に入りの状態を取り直す */
  const fetchFavorites = useCallback(async (l: DeviceList) => {
    const favs = new Set(loadPrefs().favorites);
    const targets = l.deviceList.map(toDeviceItem).filter((d) => favs.has(d.deviceId) && hasStatus(d));
    const fetched: Record<string, Status> = {};
    await Promise.all(
      targets.map(async (d) => {
        try {
          fetched[d.deviceId] = await api.getStatus(d.deviceId);
        } catch {
          /* 個別のエラーは無視（キャッシュを表示し続ける） */
        }
      }),
    );
    setStatuses((s) => ({ ...s, ...fetched }));
    const cache = loadLocal<StatusCache>(CACHE.statuses, { at: 0, data: {} });
    saveLocal(CACHE.statuses, { at: Date.now(), data: { ...cache.data, ...fetched } });
  }, []);

  const reload = useCallback(
    async (force = false) => {
      setPrefs(loadPrefs());
      setScenes(loadLocal(CACHE.scenes, []));
      const cache = loadLocal<StatusCache>(CACHE.statuses, { at: 0, data: {} });
      setStatuses(cache.data);
      try {
        if (!(await api.hasCredentials())) {
          setNeedsSetup(true);
          return;
        }
        setNeedsSetup(false);
        let l = loadLocal<DeviceList | null>(CACHE.list, null);
        if (!l || force) {
          l = await api.getDevices();
          saveLocal(CACHE.list, l);
        }
        setList(l);
        if (force || Date.now() - cache.at > STALE_MS) {
          setRefreshing(true);
          await fetchFavorites(l);
        }
      } catch (e) {
        flash(errorMessage(e));
      } finally {
        setRefreshing(false);
      }
    },
    [fetchFavorites],
  );

  useEffect(() => {
    reload();
    if (!inTauri) return;
    let unlisten: (() => void) | undefined;
    let disposed = false;
    listen("tray-panel-opened", () => reload()).then((f) => (disposed ? f() : (unlisten = f)));
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && api.hideTrayPanel();
    window.addEventListener("keydown", onKey);
    return () => {
      disposed = true;
      unlisten?.();
      window.removeEventListener("keydown", onKey);
    };
  }, [reload]);

  const run = async (id: string, command: string, parameter: unknown = "default", patch?: Status, physical = true, commandType = "command") => {
    setBusy((b) => ({ ...b, [id]: true }));
    try {
      await api.sendCommand(id, command, parameter, commandType);
      if (patch) setStatuses((s) => ({ ...s, [id]: { ...s[id], ...patch } }));
      // メインウィンドウにも反映してもらう
      if (inTauri) await emit("device-command", { id, patch, physical } satisfies DeviceCommandEvent);
      return true;
    } catch (e) {
      flash(errorMessage(e));
      return false;
    } finally {
      setBusy((b) => ({ ...b, [id]: false }));
    }
  };

  const runScene = async (s: Scene) => {
    setBusy((b) => ({ ...b, [s.sceneId]: true }));
    try {
      await api.executeScene(s.sceneId);
      flash(`「${s.sceneName}」を実行しました`, "info");
    } catch (e) {
      flash(errorMessage(e));
    } finally {
      setBusy((b) => ({ ...b, [s.sceneId]: false }));
    }
  };

  // お気に入り（非表示を除き、メインと同じ並び順）
  const hidden = new Set(prefs.hidden);
  const favs = new Set(prefs.favorites);
  const devices = (list?.deviceList ?? []).map(toDeviceItem).filter((d) => favs.has(d.deviceId) && !hidden.has(d.deviceId));
  const remotes = (list?.infraredRemoteList ?? []).map(toRemoteItem).filter((r) => favs.has(r.deviceId) && !hidden.has(r.deviceId));
  const items = sortByOrder<DeviceItem | RemoteItem>([...devices, ...remotes], (x) => x.deviceId, prefs.order);
  const sortedScenes = sortByOrder(scenes, (s) => s.sceneId, prefs.order);

  return (
    <div className={`panel${isMac ? " mac" : ""}`}>
      <header className="panel-head">
        <img src="/app-icon.svg" alt="" width={20} height={20} />
        <span className="panel-title">Switchbotter</span>
        <button className="toolbar-btn" title="状態を更新" disabled={refreshing} onClick={() => reload(true)}>
          {refreshing ? <Spinner /> : <Icon name="refresh" size={15} />}
        </button>
      </header>

      <div className="panel-body">
        {needsSetup ? (
          <div className="panel-empty">
            <p>SwitchBot との連携が必要です。</p>
            <button className="primary-btn compact" onClick={() => api.openMainWindow()}>セットアップを開く</button>
          </div>
        ) : (
          <>
            {sortedScenes.length > 0 && (
              <section>
                <h4>シーン</h4>
                <div className="panel-scenes">
                  {sortedScenes.map((s) => (
                    <button key={s.sceneId} className="panel-scene" disabled={busy[s.sceneId]} onClick={() => runScene(s)}>
                      {busy[s.sceneId] ? <Spinner size={12} /> : <Icon name="sparkles" size={13} />}
                      {s.sceneName}
                    </button>
                  ))}
                </div>
              </section>
            )}
            <section>
              <h4>お気に入り</h4>
              {items.length ? (
                <div className="qlist">
                  {items.map((x) =>
                    "kind" in x ? (
                      <DeviceRow key={x.deviceId} d={x} s={statuses[x.deviceId] ?? {}} busy={!!busy[x.deviceId]} run={run} />
                    ) : (
                      <RemoteRow key={x.deviceId} r={x} busy={!!busy[x.deviceId]} run={run} />
                    ),
                  )}
                </div>
              ) : (
                <div className="panel-empty small">
                  <Icon name="star" size={20} />
                  <p>メインウィンドウでデバイスを右クリックして「お気に入りに追加」すると、ここから操作できます。</p>
                </div>
              )}
            </section>
          </>
        )}
      </div>

      {message && <div className={`panel-msg ${message.tone}`}>{message.text}</div>}

      <footer className="panel-foot">
        <button className="panel-open" onClick={() => api.openMainWindow()}>
          <Icon name="external" size={14} />
          Switchbotter を開く
        </button>
        <kbd>{isMac ? "⌘⌥S" : "Ctrl+Alt+S"}</kbd>
      </footer>
    </div>
  );
}

type RunFn = (id: string, command: string, parameter?: unknown, patch?: Status, physical?: boolean, commandType?: string) => Promise<boolean>;

function Row({ icon, cat, on, warn, name, sub, onIcon, children }: {
  icon: Parameters<typeof Icon>[0]["name"];
  cat: string;
  on: boolean;
  warn?: boolean;
  name: string;
  sub: ReactNode;
  onIcon?: () => void;
  children?: ReactNode;
}) {
  return (
    <div className={`qrow cat-${cat}${on ? " on" : ""}${warn ? " warn" : ""}`}>
      {onIcon ? (
        <button className="qicon clickable" onClick={onIcon}>
          <Icon name={icon} size={16} />
        </button>
      ) : (
        <div className="qicon">
          <Icon name={icon} size={16} />
        </div>
      )}
      <div className="qtext">
        <div className="qname" title={name}>{name}</div>
        <div className="qsub">{sub}</div>
      </div>
      <div className="qaction">{children}</div>
    </div>
  );
}

function DeviceRow({ d, s, busy, run }: { d: DeviceItem; s: Status; busy: boolean; run: RunFn }) {
  const sum = summarize(d, s);
  const disabled = busy || d.enableCloudService === false;
  const setPower = (v: boolean) => run(d.deviceId, v ? "turnOn" : "turnOff", "default", powerPatch(s, v));
  const icon = d.kind === "lock" && !sum.on && s.lockState ? "unlock" : KIND_ICON[d.kind];

  let action: ReactNode = null;
  if (sum.toggleable) {
    action = <Toggle checked={sum.on} disabled={disabled} onChange={setPower} label={`${d.deviceName} の電源`} />;
  } else if (d.kind === "bot") {
    action = <Pill disabled={disabled} onClick={() => run(d.deviceId, "press")}>押す</Pill>;
  } else if (d.kind === "lock") {
    action = <LockButton compact locked={sum.on} disabled={disabled} onCommand={(c, p, patch) => run(d.deviceId, c, p, patch)} />;
  } else if (d.kind === "curtain") {
    const move = (open: boolean) => {
      const c = curtainCommand(d.deviceType, open);
      run(d.deviceId, c.command, c.parameter, c.patch);
    };
    action = (
      <>
        <Pill icon="up" disabled={disabled} onClick={() => move(true)} title="開く" />
        <Pill icon="down" disabled={disabled} onClick={() => move(false)} title="閉じる" />
      </>
    );
  } else if (d.kind === "meter") {
    action = <span className="qreadout">{fmtNum(s.temperature)}℃</span>;
  } else if (d.kind === "vacuum") {
    const s1 = d.deviceType.startsWith("Robot Vacuum Cleaner S1");
    action = (
      <>
        <Pill icon="play" disabled={disabled} title="開始" onClick={() => (s1 ? run(d.deviceId, "start") : run(d.deviceId, "startClean", { action: "sweep", param: { fanLevel: 1, times: 1 } }))} />
        <Pill icon="home" disabled={disabled} title="ドック" onClick={() => run(d.deviceId, "dock")} />
      </>
    );
  }

  return (
    <Row
      icon={icon}
      cat={d.category}
      on={sum.on}
      warn={sum.warn}
      name={d.deviceName}
      sub={busy ? "送信中…" : sum.sub || d.deviceType}
      onIcon={sum.toggleable && !disabled ? () => setPower(!sum.on) : undefined}
    >
      {action}
    </Row>
  );
}

function RemoteRow({ r, busy, run }: { r: RemoteItem; busy: boolean; run: RunFn }) {
  const kind = remoteKindOf(r.remoteType);
  const keys = irKeys(r.deviceId);
  const [on, setOn] = useState<boolean>(() => loadLocal(keys.on, false));
  const [ac, setAc] = useState<AcState>(() => loadLocal(keys.ac, DEFAULT_AC));

  const power = async (v: boolean) => {
    if (kind === "ac") {
      const next = { ...ac, on: v };
      if (await run(r.deviceId, "setAll", acParam(next), undefined, false)) {
        setAc(next);
        saveLocal(keys.ac, next);
      }
    } else if (await run(r.deviceId, v ? "turnOn" : "turnOff", "default", undefined, false)) {
      setOn(v);
      saveLocal(keys.on, v);
    }
  };

  const isOn = kind === "ac" ? ac.on : on;
  return (
    <Row icon="remote" cat="remote" on={isOn} name={r.deviceName} sub={busy ? "送信中…" : remoteSummary(r, on, ac)}>
      {kind === "ac" ? (
        <Toggle checked={ac.on} disabled={busy} onChange={power} label={`${r.deviceName} の運転`} />
      ) : kind !== "diy" ? (
        <>
          <Pill disabled={busy} onClick={() => power(true)}>オン</Pill>
          <Pill disabled={busy} onClick={() => power(false)}>オフ</Pill>
        </>
      ) : null}
    </Row>
  );
}
