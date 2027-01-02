import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { listen } from "@tauri-apps/api/event";
import {
  api,
  inTauri,
  isMac,
  parseDeviceList,
  parseScenes,
  type DeviceList,
  type Scene,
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
  fmtNum,
  isDualRelay,
  isLowBattery,
  KIND_ICON,
  lightCapabilities,
  lightSwatchRgb,
  meterSummary,
  parseColorTemp,
  parseRgb,
  powerPatch,
  remoteKindOf,
  resolveLightMode,
  rgbToCss,
  summarize,
  toDeviceItem,
  toRemoteItem,
  type DeviceItem,
  type RemoteItem,
  type StatusEntry,
} from "../devices";
import { useI18n } from "../i18n";
import { useIdleRelease } from "../idle";
import { CACHE, cacheCatalog, loadPrefs, PREF_KEYS, readCatalog, sortByOrder, type DeviceGroup } from "../prefs";
import { Pill, Slider, Spinner, StorageWarning, Toggle } from "./Controls";
import { groupMembers, groupState, panelTargets, useCommands, type GroupCommandBuilder, type RunFn } from "../commands";
import { statusQueue } from "../home";
import { useDeviceStatus, type StatusMap } from "../status";
import { useRemoteState } from "../useRemoteState";
import { LockButton, RelayControls } from "./DeviceCard";
import { GroupControls, groupLabel, summarizeGroup } from "./GroupCard";
import { Icon } from "./Icon";
import { LightControls } from "./LightControls";
import { remoteSummary } from "./RemoteCard";
import { ThermostatControls } from "./ThermostatControls";
import "../panel.css";

/** タスクトレイ（メニューバー）から開くクイックパネル */
export function TrayPanel() {
  const { t, err, reload: reloadLang } = useI18n();
  const errRef = useRef(err);
  errRef.current = err;

  const [list, setList] = useState<DeviceList | null>(null);
  const currentList = useRef<DeviceList | null>(null);
  const [scenes, setScenes] = useState<Scene[]>([]);
  const [prefs, setPrefs] = useState(loadPrefs);
  const { store, statuses } = useDeviceStatus({ reloadOnShow: true });
  const [refreshing, setRefreshing] = useState(false);
  const [needsSetup, setNeedsSetup] = useState<boolean | null>(null);
  const [loadError, setLoadError] = useState("");
  const [message, setMessage] = useState<{ text: string; tone: "error" | "info" } | null>(null);
  const messageTimer = useRef<ReturnType<typeof setTimeout>>();
  const generation = useRef(0);
  const flash = useCallback((text: string, tone: "error" | "info" = "error") => {
    clearTimeout(messageTimer.current);
    setMessage({ text, tone });
    messageTimer.current = setTimeout(() => setMessage(null), 4000);
  }, []);
  const { run, runGroup, runScene, busy } = useCommands(store, flash);
  useIdleRelease(refreshing || busy.size > 0, store.hasWork);

  const reset = useCallback((error = "") => {
    generation.current++;
    store.reset();
    currentList.current = null;
    setList(null);
    setScenes([]);
    setLoadError(error);
    setNeedsSetup(!error);
    setRefreshing(false);
    setMessage(null);
  }, [store]);

  const applyList = useCallback((devices: DeviceList, refresh: "force" | "stale" | "cache") => {
    // 一覧の取得中にメイン画面で加えられた変更も反映する。
    const p = loadPrefs();
    currentList.current = devices;
    setList(devices);
    setPrefs(p);
    const targets = panelTargets(devices.deviceList.map(toDeviceItem), p);
    store.setDevices(targets);
    const stale = store.syncCache();
    if (refresh === "cache") return;
    return store.refresh(refresh === "force" ? statusQueue(targets, p) : stale);
  }, [store]);

  const reload = useCallback(async (force = false) => {
    const seq = ++generation.current;
    const active = () => seq === generation.current;
    reloadLang();
    setRefreshing(true);
    setLoadError("");
    let authorized = false;
    try {
      const signedIn = await api.hasCredentials();
      if (!active()) return;
      if (!signedIn) return reset();
      authorized = true;
      setNeedsSetup(false);
      const cached = parseDeviceList(readCatalog(CACHE.list));
      const savedScenes = parseScenes(readCatalog(CACHE.scenes));
      if (!savedScenes) setScenes([]);
      const updateScenes = async () => {
        if (savedScenes && !force) return setScenes(savedScenes);
        try {
          const next = await api.getScenes();
          if (active()) {
            setScenes(next);
            cacheCatalog(CACHE.scenes, next);
          }
        } catch (e) {
          if (active()) flash(errRef.current(e));
        }
      };
      const updateDevices = async () => {
        const l = !cached || force ? await api.getDevices() : cached;
        if (!active()) return;
        if (l !== cached) cacheCatalog(CACHE.list, l);
        await applyList(l, force ? "force" : "stale");
      };
      await Promise.all([updateDevices(), updateScenes()]);
    } catch (e) {
      if (active()) {
        if (!authorized || !currentList.current || !readCatalog(CACHE.list)) return reset(errRef.current(e));
        flash(errRef.current(e));
      }
    } finally {
      if (active()) setRefreshing(false);
    }
  }, [reloadLang, applyList, reset, flash]);

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let disposed = false;
    // 初回の表示イベントがスクリプトの読み込みより先でも一度だけ取得する。
    if (inTauri) {
      let opened = false;
      listen("tray-panel-opened", () => {
        if (disposed) return;
        opened = true;
        void reload();
      }).then((f) => {
        if (disposed) return f();
        unlisten = f;
        if (!opened && !document.hidden) void reload();
      }).catch((e) => { if (!disposed) reset(errRef.current(e)); });
    } else {
      queueMicrotask(() => { if (!disposed) void reload(); });
    }
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && api.hideTrayPanel();
    const onStorage = (e: StorageEvent) => {
      if (e.key === null || (e.key === CACHE.list && e.newValue === null)) return reset();
      if (!currentList.current) return;
      if (e.key === CACHE.scenes) {
        setScenes(parseScenes(readCatalog(CACHE.scenes)) ?? []);
        return;
      }
      if (e.key !== CACHE.list && !PREF_KEYS.some((key) => key === e.key)) return;
      const next = e.key === CACHE.list ? parseDeviceList(readCatalog(CACHE.list)) : currentList.current;
      if (next) void applyList(next, document.hasFocus() && !document.hidden ? "stale" : "cache");
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("storage", onStorage);
    return () => {
      disposed = true;
      generation.current++;
      clearTimeout(messageTimer.current);
      unlisten?.();
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("storage", onStorage);
    };
  }, [reload, reset, applyList]);

  // お気に入り（非表示を除き、メインと同じ並び順。グループも含む）
  const { hidden, deviceById, items } = useMemo(() => {
    const hidden = new Set(prefs.hidden);
    const favs = new Set(prefs.favorites);
    const allDevices = (list?.deviceList ?? []).map(toDeviceItem);
    const deviceById = new Map(allDevices.map((d) => [d.deviceId, d]));
    const devices = allDevices.filter((d) => favs.has(d.deviceId) && !hidden.has(d.deviceId));
    const remotes = (list?.infraredRemoteList ?? []).map(toRemoteItem).filter((r) => favs.has(r.deviceId) && !hidden.has(r.deviceId));
    const favGroups = prefs.groups.filter((g) => favs.has(g.id));
    type PanelItem =
      | { kind: "device"; id: string; item: DeviceItem }
      | { kind: "remote"; id: string; item: RemoteItem }
      | { kind: "group"; id: string; item: DeviceGroup };
    const items = sortByOrder<PanelItem>(
      [
        ...devices.map((item) => ({ kind: "device" as const, id: item.deviceId, item })),
        ...remotes.map((item) => ({ kind: "remote" as const, id: item.deviceId, item })),
        ...favGroups.map((item) => ({ kind: "group" as const, id: item.id, item })),
      ],
      (x) => x.id,
      prefs.order,
    );
    return { hidden, deviceById, items };
  }, [list, prefs]);
  const sortedScenes = useMemo(() => sortByOrder(scenes, (s) => s.sceneId, prefs.order), [scenes, prefs.order]);

  return (
    <div className={`panel${isMac ? " mac" : ""}`}>
      <header className="panel-head">
        <img src="/app-icon.svg" alt="" width={20} height={20} />
        <span className="panel-title">Switchbotter</span>
        <button className="toolbar-btn" title={t("menu.refresh")} disabled={refreshing} onClick={() => reload(true)}>
          {refreshing ? <Spinner /> : <Icon name="refresh" size={15} />}
        </button>
      </header>

      <StorageWarning />
      <div className="panel-body">
        {needsSetup === null || (!needsSetup && !list && refreshing) ? (
          <div className="panel-empty"><Spinner /></div>
        ) : loadError ? (
          <div className="panel-empty">
            <p role="alert">{loadError}</p>
            <button className="primary-btn compact" onClick={() => reload(true)}>{t("upd.retry")}</button>
          </div>
        ) : needsSetup ? (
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
                    <button key={s.sceneId} className="panel-scene" disabled={busy.has(s.sceneId)} onClick={() => runScene(s)}>
                      {busy.has(s.sceneId) ? <Spinner size={12} /> : <Icon name="sparkles" size={13} />}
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
                  {items.map((x) => {
                    if (x.kind === "device") {
                      return <DeviceRow key={x.id} d={x.item} entry={statuses[x.id]} busy={busy.has(x.id)} run={run} onRetry={() => store.refresh([x.id])} />;
                    }
                    if (x.kind === "group") {
                      const members = groupMembers(x.item.deviceIds, deviceById, hidden);
                      return (
                        <GroupRow
                          key={x.id}
                          g={x.item}
                          members={members}
                          statuses={statuses}
                          busy={busy.has(x.id) || members.some((d) => busy.has(d.deviceId))}
                          onRetry={(ids) => store.refresh(ids)}
                          run={(targets, build) => runGroup(x.id, targets, build)}
                        />
                      );
                    }
                    return <RemoteRow key={x.id} r={x.item} busy={busy.has(x.id)} run={run} />;
                  })}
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

      {message && <div role={message.tone === "error" ? "alert" : "status"} className={`panel-msg ${message.tone}`}>{message.text}</div>}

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
    <div className={`qrow ${cat.startsWith("cat-") ? cat : `cat-${cat}`}${on ? " on" : ""}${warn ? " warn" : ""}`} style={style}>
      {onIcon ? (
        <button className="qicon clickable" aria-label={name} aria-pressed={on} onClick={onIcon}>
          <Icon name={icon} size={16} />
        </button>
      ) : (
        <div className="qicon">
          <Icon name={icon} size={16} />
        </div>
      )}
      <div className="qtext">
        <div className="qname" title={name}>{name}</div>
        <div className="qsub" title={typeof sub === "string" ? sub : undefined}>{sub}</div>
      </div>
      <div className="qaction">{children}</div>
      {below && <div className="qbelow">{below}</div>}
    </div>
  );
}

function DeviceRow({ d, entry, busy, run, onRetry }: {
  d: DeviceItem; entry?: StatusEntry; busy: boolean; run: RunFn; onRetry: () => void;
}) {
  const { t, err } = useI18n();
  if (!entry?.data || entry.confirming || entry.error != null || d.enableCloudService === false) {
    const failed = entry?.error != null;
    const sub = d.enableCloudService === false ? t("st.cloudOff") : failed ? err(entry.error)
      : entry?.confirming ? t("st.confirming") : d.kind === "hub" ? d.deviceType : "…";
    return (
      <Row icon={KIND_ICON[d.kind]} cat={d.category} name={d.deviceName} on={false} warn={failed} sub={sub}>
        {failed && <Pill icon="refresh" title={t("upd.retry")} disabled={entry.loading} onClick={onRetry} />}
        {(entry?.loading || entry?.confirming) && <Spinner size={12} />}
      </Row>
    );
  }
  const s = entry.data;
  const sum = summarize(d, s, t);
  const disabled = busy;
  const setPower = (v: boolean) => run(d.deviceId, v ? "turnOn" : "turnOff", "default", powerPatch(d, s, v));
  const icon = d.kind === "lock" && s.lockState === "unlocked" ? "unlock" : KIND_ICON[d.kind];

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
            const c = colorCommand(rgb);
            run(d.deviceId, c.command, c.parameter, c.patch);
          }}
          onColorTemp={(k) => {
            const c = colorTempCommand(k);
            run(d.deviceId, c.command, c.parameter, c.patch);
          }}
        />
      );
    } else if (d.kind === "thermostat") {
      below = (
        <ThermostatControls deviceId={d.deviceId} s={s} disabled={disabled} onCommand={(c, p, patch) => run(d.deviceId, c, p, patch)} />
      );
    }
  } else if (isDualRelay(d)) {
    below = <RelayControls device={d} s={s} disabled={disabled} onCommand={(c, p, patch) => run(d.deviceId, c, p, patch)} />;
  } else if (d.kind === "bot") {
    action = <Pill disabled={disabled} onClick={() => run(d.deviceId, "press")}>{t("dev.press")}</Pill>;
  } else if (d.kind === "lock") {
    action = (
      <>
        {s.lockState !== "locked" && s.lockState !== "unlocked"
          && <Pill icon="refresh" title={t("menu.refresh")} disabled={entry.loading} onClick={onRetry} />}
        <LockButton compact locked={sum.on} disabled={disabled} onCommand={(c, p, patch) => run(d.deviceId, c, p, patch)} />
      </>
    );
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
          label={t("dev.position")}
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
  } else if (d.kind === "meter" && Number.isFinite(s.temperature)) {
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
      warn={sum.warn || entry.lockMismatch}
      name={d.deviceName}
      sub={busy ? t("panel.sending") : entry.lockMismatch ? `${sum.sub} · ${t("st.lockMismatch")}` : d.kind === "meter" && action
        ? meterSummary(d, s, t, false) || d.deviceType
        : sum.sub || d.deviceType}
      style={rowStyle}
      onIcon={sum.toggleable && !disabled ? () => setPower(!sum.on) : undefined}
      below={below}
    >
      {isLowBattery(s) && (
        <span className="battery low" title={t("dev.battery")}>
          <Icon name="battery" size={14} />{s.battery}%
        </span>
      )}
      {action}
    </Row>
  );
}

function GroupRow({
  g,
  members,
  statuses,
  busy,
  onRetry,
  run,
}: {
  g: DeviceGroup;
  members: DeviceItem[];
  statuses: StatusMap;
  onRetry: (ids: string[]) => void;
  busy: boolean;
  run: (targets: DeviceItem[], build: GroupCommandBuilder) => void;
}) {
  const { t } = useI18n();
  const { failed, waiting } = groupState(members, statuses);
  if (waiting || failed.length) {
    return (
      <Row icon="layers" cat="group" name={g.name} on={false} warn={!!failed.length}
        sub={failed.length ? t("grp.unavailable", { n: failed.length }) : "…"}>
        {failed.length ? <Pill icon="refresh" title={t("upd.retry")}
          disabled={busy || failed.some((d) => statuses[d.deviceId].loading)}
          onClick={() => onRetry(failed.map((d) => d.deviceId))} /> : <Spinner size={12} />}
      </Row>
    );
  }
  const sum = summarizeGroup(members, (id) => statuses[id]?.data ?? {});
  const disabled = busy || sum.members.length === 0;
  const toggleable = sum.toggleTargets.length > 0;

  const setPower = (v: boolean) =>
    run(sum.toggleTargets, (d, s) => ({
      command: v ? "turnOn" : "turnOff",
      parameter: "default",
      patch: powerPatch(d, s, v),
    }));

  const action = toggleable
    ? <Toggle checked={sum.on} disabled={disabled} onChange={setPower} label={t("dev.power", { name: g.name })} />
    : null;
  const below = sum.curtainMembers.length || sum.lightMembers.length
    ? <GroupControls sum={sum} disabled={disabled} onCommand={run} compact />
    : null;
  const sub = groupLabel(sum, t);
  const rowStyle: CSSProperties | undefined = sum.swatch
    ? ({ "--c": rgbToCss(sum.swatch), "--c-ink": contrastInk(sum.swatch) } as CSSProperties)
    : undefined;

  return (
    <Row
      icon={sum.icon}
      cat={sum.catClass}
      on={sum.on}
      name={g.name}
      sub={busy ? t("panel.sending") : sub}
      style={rowStyle}
      onIcon={toggleable && !disabled ? () => setPower(!sum.on) : undefined}
      below={below}
    >
      {action}
    </Row>
  );
}

function RemoteRow({ r, busy, run }: { r: RemoteItem; busy: boolean; run: RunFn }) {
  const { t } = useI18n();
  const kind = remoteKindOf(r.remoteType);
  const { on, setOn, ac, setAc } = useRemoteState(r.deviceId);

  const power = async (v: boolean) => {
    if (kind === "ac") {
      const next = { ...ac, on: v };
      if (await run(r.deviceId, "setAll", acParam(next), undefined, false)) {
        setAc(next);
      }
    } else if (await run(r.deviceId, v ? "turnOn" : "turnOff", "default", undefined, false)) {
      setOn(v);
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
