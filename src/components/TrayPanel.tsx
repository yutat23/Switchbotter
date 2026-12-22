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
import { CACHE, loadPrefs, sortByOrder, type DeviceGroup, type StatusCache } from "../prefs";
import { Pill, Slider, Spinner, Toggle } from "./Controls";
import { LockButton } from "./DeviceCard";
import { summarizeGroup, type GroupCommandBuilder } from "./GroupCard";
import { Icon } from "./Icon";
import { LightControls } from "./LightControls";
import { remoteSummary } from "./RemoteCard";
import { ThermostatControls } from "./ThermostatControls";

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

  /** お気に入り（グループメンバー含む）の状態を取り直す */
  const fetchFavorites = useCallback(async (l: DeviceList) => {
    const p = loadPrefs();
    const favs = new Set(p.favorites);
    const targetIds = new Set<string>(p.favorites);
    p.groups.forEach((g) => {
      if (favs.has(g.id)) g.deviceIds.forEach((id) => targetIds.add(id));
    });
    const targets = l.deviceList.map(toDeviceItem).filter((d) => targetIds.has(d.deviceId) && hasStatus(d));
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

  const runGroup = async (groupId: string, targets: DeviceItem[], build: GroupCommandBuilder) => {
    const jobs = targets
      .map((d) => ({ d, cmd: build(d, statuses[d.deviceId] ?? {}) }))
      .filter((x): x is { d: DeviceItem; cmd: NonNullable<ReturnType<GroupCommandBuilder>> } => !!x.cmd);
    if (!jobs.length) return;
    setBusy((b) => ({ ...b, [groupId]: true }));
    let firstError: unknown;
    try {
      await Promise.all(
        jobs.map(async ({ d, cmd }) => {
          try {
            await api.sendCommand(d.deviceId, cmd.command, cmd.parameter ?? "default", "command");
            if (cmd.patch) setStatuses((s) => ({ ...s, [d.deviceId]: { ...s[d.deviceId], ...cmd.patch } }));
            if (inTauri) await emit("device-command", { id: d.deviceId, patch: cmd.patch, physical: true } satisfies DeviceCommandEvent);
          } catch (e) {
            if (firstError === undefined) firstError = e;
          }
        }),
      );
      if (firstError !== undefined) flash(err(firstError));
    } finally {
      setBusy((b) => ({ ...b, [groupId]: false }));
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

  // お気に入り（非表示を除き、メインと同じ並び順。グループも含む）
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
                  {items.map((x) => {
                    if (x.kind === "device") {
                      return <DeviceRow key={x.id} d={x.item} s={statuses[x.id] ?? {}} busy={!!busy[x.id]} run={run} />;
                    }
                    if (x.kind === "group") {
                      const members = x.item.deviceIds
                        .map((did) => deviceById.get(did))
                        .filter((d): d is DeviceItem => !!d);
                      return (
                        <GroupRow
                          key={x.id}
                          g={x.item}
                          members={members}
                          statuses={statuses}
                          busy={!!busy[x.id]}
                          run={(targets, build) => runGroup(x.id, targets, build)}
                        />
                      );
                    }
                    return <RemoteRow key={x.id} r={x.item} busy={!!busy[x.id]} run={run} />;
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
    <div className={`qrow ${cat.startsWith("cat-") ? cat : `cat-${cat}`}${on ? " on" : ""}${warn ? " warn" : ""}`} style={style}>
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
  const setPower = (v: boolean) => run(d.deviceId, v ? "turnOn" : "turnOff", "default", powerPatch(d, s, v));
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
    } else if (d.kind === "thermostat") {
      below = (
        <ThermostatControls deviceId={d.deviceId} s={s} disabled={disabled} onCommand={(c, p, patch) => run(d.deviceId, c, p, patch)} />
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

function GroupRow({
  g,
  members,
  statuses,
  busy,
  run,
}: {
  g: DeviceGroup;
  members: DeviceItem[];
  statuses: Record<string, Status>;
  busy: boolean;
  run: (targets: DeviceItem[], build: GroupCommandBuilder) => void;
}) {
  const { t } = useI18n();
  const sum = summarizeGroup(members, (id) => statuses[id] ?? {});
  const disabled = busy || sum.members.length === 0;
  const toggleable = sum.toggleTargets.length > 0;

  const setPower = (v: boolean) =>
    run(sum.toggleTargets, (d, s) => ({
      command: v ? "turnOn" : "turnOff",
      parameter: "default",
      patch: powerPatch(d, s, v),
    }));

  let action: ReactNode = null;
  let below: ReactNode = null;
  if (toggleable) {
    action = <Toggle checked={sum.on} disabled={disabled} onChange={setPower} label={t("dev.power", { name: g.name })} />;
  } else if (sum.allCurtains) {
    action = (
      <>
        <Pill icon="up" disabled={disabled} onClick={() => run(sum.curtainMembers, (d) => curtainCommand(d.deviceType, true))} title={t("dev.open")} />
        <Pill icon="down" disabled={disabled} onClick={() => run(sum.curtainMembers, (d) => curtainCommand(d.deviceType, false))} title={t("dev.close")} />
      </>
    );
  }

  if (sum.lightMembers.length > 0) {
    below = (
      <LightControls
        compact
        caps={sum.lightCaps}
        brightness={sum.brightness}
        colorTemp={sum.colorTemp}
        rgb={sum.rgb}
        disabled={disabled}
        onBrightness={(v) => {
          const c = brightnessCommand(v);
          run(sum.lightMembers, () => c);
        }}
        onColor={(rgb) => {
          const c = colorCommand(rgb);
          const colorLights = sum.lightMembers.filter((d) => lightCapabilities(d.deviceType).color);
          colorLights.forEach((d) => rememberLightMode(d.deviceId, "color"));
          run(colorLights, () => c);
        }}
        onColorTemp={(k) => {
          const c = colorTempCommand(k);
          const tempLights = sum.lightMembers.filter((d) => lightCapabilities(d.deviceType).colorTemp);
          tempLights.forEach((d) => rememberLightMode(d.deviceId, "temp"));
          run(tempLights, () => c);
        }}
      />
    );
  }

  const sub =
    sum.members.length === 0
      ? t("grp.noMembers")
      : sum.allCurtains
        ? sum.onCount > 0
          ? t("grp.nOpenOf", { on: sum.onCount, total: sum.totalCount })
          : t("grp.allClosedCount", { total: sum.totalCount })
        : toggleable
          ? sum.onCount === 0
            ? t("grp.allOffCount", { total: sum.totalCount })
            : sum.onCount === sum.totalCount
              ? t("grp.allOnCount", { total: sum.totalCount })
              : t("grp.nOnOf", { on: sum.onCount, total: sum.totalCount })
          : t("grp.memberCount", { n: sum.members.length });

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
