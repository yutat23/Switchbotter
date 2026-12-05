import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { emit, listen } from "@tauri-apps/api/event";
import {
  api,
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
  brightnessCommand,
  colorCommand,
  colorTempCommand,
  contrastInk,
  curtainCanPause,
  curtainCommand,
  curtainHasPosition,
  curtainPositionCommand,
  DEFAULT_AC,
  fmtNum,
  hasStatus,
  irKeys,
  KIND_ICON,
  lightCapabilities,
  lightSwatchRgb,
  parseColorTemp,
  parseRgb,
  powerPatch,
  rememberLightMode,
  remoteKindOf,
  resolveLightMode,
  rgbToCss,
  summarize,
  toDeviceItem,
  toRemoteItem,
  type AcState,
  type DeviceItem,
  type RemoteItem,
} from "../devices";
import { useI18n } from "../i18n";
import { CACHE, loadPrefs, sortByOrder, type StatusCache } from "../prefs";
import { Pill, Slider, Spinner, Toggle } from "./Controls";
import { LockButton } from "./DeviceCard";
import { Icon } from "./Icon";
import { LightControls } from "./LightControls";
import { remoteSummary } from "./RemoteCard";

/** 状態のキャッシュがこれより古ければ、パネルを開いたときに取り直す */
const STALE_MS = 2 * 60_000;

/** タスクトレイ（メニューバー）から開くクイックパネル */
export function TrayPanel() {
  const { t, err, reload: reloadLang } = useI18n();
  const errRef = useRef(err);
  errRef.current = err;

  const [list, setList] = useState<DeviceList | null>(() => loadLocal(CACHE.list, null));
  const [scenes, setScenes] = useState<Scene[]>(() => loadLocal(CACHE.scenes, []));
  const [statuses, setStatuses] = useState<Record<string, Status>>(() => loadLocal<StatusCache>(CACHE.statuses, { at: 0, data: {} }).data);
  const [prefs, setPrefs] = useState(loadPrefs);
  const [busy, setBusy] = useState<Record<string, boolean>>({});
  const [refreshing, setRefreshing] = useState(false);
  const [needsSetup, setNeedsSetup] = useState(false);
  const [message, setMessage] = useState<{ text: string; tone: "error" | "info" } | null>(null);

  const flash = useCallback((text: string, tone: "error" | "info" = "error") => {
    setMessage({ text, tone });
    setTimeout(() => setMessage((m) => (m?.text === text ? null : m)), 4000);
  }, []);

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
      reloadLang();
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
        flash(errRef.current(e));
      } finally {
        setRefreshing(false);
      }
    },
    [fetchFavorites, reloadLang, flash],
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

  const run: RunFn = async (id, command, parameter = "default", patch, physical = true, commandType = "command") => {
    setBusy((b) => ({ ...b, [id]: true }));
    try {
      await api.sendCommand(id, command, parameter, commandType);
      if (patch) setStatuses((s) => ({ ...s, [id]: { ...s[id], ...patch } }));
      // メインウィンドウにも反映してもらう
      if (inTauri) await emit("device-command", { id, patch, physical } satisfies DeviceCommandEvent);
      return true;
    } catch (e) {
      flash(err(e));
      return false;
    } finally {
      setBusy((b) => ({ ...b, [id]: false }));
    }
  };

  const runScene = async (s: Scene) => {
    setBusy((b) => ({ ...b, [s.sceneId]: true }));
    try {
      await api.executeScene(s.sceneId);
      flash(t("home.sceneDone", { name: s.sceneName }), "info");
    } catch (e) {
      flash(err(e));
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
        <button className="toolbar-btn" title={t("menu.refresh")} disabled={refreshing} onClick={() => reload(true)}>
          {refreshing ? <Spinner /> : <Icon name="refresh" size={15} />}
        </button>
      </header>

      <div className="panel-body">
        {needsSetup ? (
          <div className="panel-empty">
            <p>{t("panel.needSetup")}</p>
            <button className="primary-btn compact" onClick={() => api.openMainWindow()}>{t("panel.openSetup")}</button>
          </div>
        ) : (
          <>
            {sortedScenes.length > 0 && (
              <section>
                <h4>{t("view.scene")}</h4>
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
              <h4>{t("view.favorite")}</h4>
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
                  <p>{t("panel.noFav")}</p>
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
          {t("tray.open")}
        </button>
        <kbd>{isMac ? "⌘⌥S" : "Ctrl+Alt+S"}</kbd>
      </footer>
    </div>
  );
}

type RunFn = (id: string, command: string, parameter?: unknown, patch?: Status, physical?: boolean, commandType?: string) => Promise<boolean>;

function Row({ icon, cat, on, warn, name, sub, style, onIcon, children, below }: {
  icon: Parameters<typeof Icon>[0]["name"];
  cat: string;
  on: boolean;
  warn?: boolean;
  name: string;
  sub: ReactNode;
  style?: CSSProperties;
  onIcon?: () => void;
  children?: ReactNode;
  /** 2行目に置く操作（カーテンの開き具合など） */
  below?: ReactNode;
}) {
  return (
    <div className={`qrow cat-${cat}${on ? " on" : ""}${warn ? " warn" : ""}`} style={style}>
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
      {below && <div className="qbelow">{below}</div>}
    </div>
  );
}

function DeviceRow({ d, s, busy, run }: { d: DeviceItem; s: Status; busy: boolean; run: RunFn }) {
  const { t } = useI18n();
  const sum = summarize(d, s, t);
  const disabled = busy || d.enableCloudService === false;
  const setPower = (v: boolean) => run(d.deviceId, v ? "turnOn" : "turnOff", "default", powerPatch(s, v));
  const icon = d.kind === "lock" && !sum.on && s.lockState ? "unlock" : KIND_ICON[d.kind];

  let action: ReactNode = null;
  let below: ReactNode = null;
  if (sum.toggleable) {
    action = <Toggle checked={sum.on} disabled={disabled} onChange={setPower} label={t("dev.power", { name: d.deviceName })} />;
    // 照明は明るさ・色温度・色も操作できる
    if (d.kind === "light") {
      const caps = lightCapabilities(d.deviceType);
      const mode = resolveLightMode(d.deviceId, s, caps);
      below = (
        <LightControls
          compact
          caps={caps}
          brightness={typeof s.brightness === "number" ? s.brightness : 100}
          colorTemp={mode === "temp" ? parseColorTemp(s) : null}
          rgb={caps.color ? parseRgb(s.color) : null}
          disabled={disabled}
          onBrightness={(v) => {
            const c = brightnessCommand(v);
            run(d.deviceId, c.command, c.parameter, c.patch);
          }}
          onColor={(rgb) => {
            rememberLightMode(d.deviceId, "color");
            const c = colorCommand(rgb);
            run(d.deviceId, c.command, c.parameter, c.patch);
          }}
          onColorTemp={(k) => {
            rememberLightMode(d.deviceId, "temp");
            const c = colorTempCommand(k);
            run(d.deviceId, c.command, c.parameter, c.patch);
          }}
        />
      );
    }
  } else if (d.kind === "bot") {
    action = <Pill disabled={disabled} onClick={() => run(d.deviceId, "press")}>{t("dev.press")}</Pill>;
  } else if (d.kind === "lock") {
    action = <LockButton compact locked={sum.on} disabled={disabled} onCommand={(c, p, patch) => run(d.deviceId, c, p, patch)} />;
  } else if (d.kind === "curtain") {
    const move = (open: boolean) => {
      const c = curtainCommand(d.deviceType, open);
      run(d.deviceId, c.command, c.parameter, c.patch);
    };
    action = (
      <>
        <Pill icon="up" disabled={disabled} onClick={() => move(true)} title={t("dev.open")} />
        {curtainCanPause(d.deviceType) && (
          <Pill icon="pause" disabled={disabled} onClick={() => run(d.deviceId, "pause")} title={t("dev.pause")} />
        )}
        <Pill icon="down" disabled={disabled} onClick={() => move(false)} title={t("dev.close")} />
      </>
    );
    // 開き具合をスライダーで指定する（離したときに送信）
    if (curtainHasPosition(d.deviceType)) {
      const pos = typeof s.slidePosition === "number" ? s.slidePosition : 0;
      below = (
        <Slider
          value={100 - pos}
          disabled={disabled}
          format={(v) => t("st.percentOpen", { n: v })}
          onCommit={(v) => {
            const c = curtainPositionCommand(d.deviceType, v);
            run(d.deviceId, c.command, c.parameter, c.patch);
          }}
        />
      );
    }
  } else if (d.kind === "meter") {
    action = <span className="qreadout">{fmtNum(s.temperature)}℃</span>;
  } else if (d.kind === "vacuum") {
    const s1 = d.deviceType.startsWith("Robot Vacuum Cleaner S1");
    action = (
      <>
        <Pill
          icon="play"
          disabled={disabled}
          title={t("dev.start")}
          onClick={() => (s1 ? run(d.deviceId, "start") : run(d.deviceId, "startClean", { action: "sweep", param: { fanLevel: 1, times: 1 } }))}
        />
        <Pill icon="home" disabled={disabled} title={t("dev.dock")} onClick={() => run(d.deviceId, "dock")} />
      </>
    );
  }

  let rowStyle: CSSProperties | undefined;
  if (d.kind === "light" && sum.on) {
    const swatch = lightSwatchRgb(d.deviceId, s, lightCapabilities(d.deviceType));
    if (swatch) rowStyle = { "--c": rgbToCss(swatch), "--c-ink": contrastInk(swatch) } as CSSProperties;
  }

  return (
    <Row
      icon={icon}
      cat={d.category}
      on={sum.on}
      warn={sum.warn}
      name={d.deviceName}
      sub={busy ? t("panel.sending") : sum.sub || d.deviceType}
      style={rowStyle}
      onIcon={sum.toggleable && !disabled ? () => setPower(!sum.on) : undefined}
      below={below}
    >
      {action}
    </Row>
  );
}

function RemoteRow({ r, busy, run }: { r: RemoteItem; busy: boolean; run: RunFn }) {
  const { t } = useI18n();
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
    <Row icon="remote" cat="remote" on={isOn} name={r.deviceName} sub={busy ? t("panel.sending") : remoteSummary(r, on, ac, t)}>
      {kind === "ac" ? (
        <Toggle checked={ac.on} disabled={busy} onChange={power} label={t("ac.power", { name: r.deviceName })} />
      ) : kind !== "diy" ? (
        <>
          <Pill disabled={busy} onClick={() => power(true)}>{t("ir.on")}</Pill>
          <Pill disabled={busy} onClick={() => power(false)}>{t("ir.off")}</Pill>
        </>
      ) : null}
    </Row>
  );
}
