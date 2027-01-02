import { lazy, memo, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  api,
  inTauri,
  isMac,
  loadChoice,
  loadLocal,
  saveLocal,
  type DeviceList,
} from "../api";
import { groupMembers, useCommands, type RunFn } from "../commands";
import { useHomeData } from "../useHomeData";
import {
  hasStatus,
  toRemoteItem,
  viewKey,
  VIEWS,
  type Category,
  type DeviceItem,
  type RemoteItem,
  type StatusEntry,
  type View,
} from "../devices";
import { isHistoryDevice, type HistoryRange, type Metric } from "../history";
import { homeSections, makeMatcher, quickViews, sceneArt } from "../home";
import { useI18n } from "../i18n";
import { applyReorder, clearDeviceCache, INTERVALS, loadPrefs, moveItem, savePrefs, sortByOrder, toggleIn, type DeviceGroup, type Prefs } from "../prefs";
import { moveDevice, roomLookup, saveRoom, type Room } from "../rooms";
import { startAutoCheck, updateInProgress } from "../updater";
import { useIdleRelease } from "../idle";
import { Attention, RetryFailed } from "./Attention";
import { ContextMenu, type MenuEntry } from "./ContextMenu";
import { Spinner, StorageWarning } from "./Controls";
import { DeviceCard } from "./DeviceCard";
import { GroupCard } from "./GroupCard";
import { Icon } from "./Icon";
import { RemoteCard } from "./RemoteCard";
import type { RoomSelection } from "./Rooms";
import { MenuTrigger, SortableGrid, type MenuTarget } from "./SortableGrid";
import { SummaryChips } from "./SummaryChips";
import { UpdateBanner } from "./UpdateBanner";
import { WindowControls } from "./WindowControls";
import "../rooms.css";

const GroupEditor = lazy(() => import("./GroupEditor").then((m) => ({ default: m.GroupEditor })));
const HistoryOverview = lazy(() => import("./HistoryOverview").then((m) => ({ default: m.HistoryOverview })));
const HistorySheet = lazy(() => import("./HistorySheet").then((m) => ({ default: m.HistorySheet })));
const RoomEditor = lazy(() => import("./RoomEditor").then((m) => ({ default: m.RoomEditor })));
const AssignRoom = lazy(() => import("./RoomEditor").then((m) => ({ default: m.AssignRoom })));
const RoomOverview = lazy(() => import("./Rooms").then((m) => ({ default: m.RoomOverview })));
const Rooms = lazy(() => import("./Rooms").then((m) => ({ default: m.Rooms })));
const Settings = lazy(() => import("./Settings").then((m) => ({ default: m.Settings })));

interface Toast {
  id: number;
  text: string;
  tone: "error" | "info";
  undoHide?: { deviceId: string; favoriteIndex: number };
}

const CATEGORY_ORDER: Category[] = [
  "light",
  "switch",
  "curtain",
  "lock",
  "climate",
  "sensor",
  "appliance",
  "remote",
  "hub",
];

const isCategory = (v: View): v is Category => CATEGORY_ORDER.some((cat) => cat === v);
const shortcuts = VIEWS.filter((v) => !isCategory(v.id));

/** 操作コールバックをタイル内で束縛し、ほかの機器の更新では描画し直さない。 */
const ItemTile = memo(function ItemTile({ item, entry, busy, favorite, toggle, run, refresh, showHistory }: {
  item: DeviceItem | RemoteItem;
  entry?: StatusEntry;
  busy: boolean;
  favorite: boolean;
  toggle: (id: string) => void;
  run: RunFn;
  refresh: (ids: string[]) => void;
  showHistory: (target: { id: string }) => void;
}) {
  const id = item.deviceId;
  const common = { busy, favorite, onFavorite: () => toggle(id) };
  return "kind" in item ? (
    <DeviceCard
      {...common}
      device={item}
      entry={entry}
      onRetry={() => refresh([id])}
      onCommand={(cmd, param, patch, type) => run(id, cmd, param, patch, true, type)}
      onHistory={() => showHistory({ id })}
    />
  ) : (
    <RemoteCard
      {...common}
      remote={item}
      onCommand={(cmd, param, type) => run(id, cmd, param, undefined, false, type)}
    />
  );
});

export function Home({ initialList, onLogout }: { initialList?: DeviceList; onLogout: () => void }) {
  const { t, err, lang } = useI18n();
  const [preferredView, setView] = useState<View>(() =>
    !inTauri && location.hash === "#compare" ? "history" : loadChoice("view", VIEWS.map((v) => v.id), "all"));
  const [query, setQuery] = useState("");
  const [layout, setLayout] = useState<"grid" | "list">(() =>
    !inTauri && new URLSearchParams(location.search).has("list") ? "list" : loadChoice("layout", ["grid", "list"] as const, "grid"),
  );
  const [collapsed, setCollapsed] = useState(() => loadLocal<View[]>("collapsed", []));
  const contentRef = useRef<HTMLDivElement>(null);
  // デモモード（ブラウザ）では #settings で設定を開いた状態にできる（UI 確認用）
  const [settingsOpen, setSettingsOpen] = useState(() => !inTauri && location.hash === "#settings");
  const [intervalMin, setIntervalMin] = useState<number>(() => loadChoice("refreshMinutes", INTERVALS, 5));
  const [prefs, setPrefs] = useState<Prefs>(loadPrefs);
  const [menu, setMenu] = useState<MenuTarget | null>(null);
  const [groupEditor, setGroupEditor] = useState<{ group?: DeviceGroup; deleting?: boolean } | null>(null);
  const [history, setHistory] = useState<{ id: string; metric?: Metric["id"]; range?: HistoryRange } | null>(() =>
    !inTauri && location.hash === "#history" ? { id: "M1" } : null);
  const [roomSelection, setRoomSelection] = useState<RoomSelection | null>(null);
  const [roomEditor, setRoomEditor] = useState<{ room?: Room; initialDeviceId?: string } | null>(null);
  const [assignId, setAssignId] = useState<string | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const toastId = useRef(0);
  const toastTimers = useRef(new Set<ReturnType<typeof setTimeout>>());
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const timers = toastTimers.current;
    return () => {
      timers.forEach((timer) => clearTimeout(timer));
      timers.clear();
    };
  }, []);

  const pushToast = useCallback((text: string, tone: Toast["tone"] = "error", undoHide?: Toast["undoHide"]) => {
    const id = ++toastId.current;
    setToasts((t) => [...t.slice(-2), { id, text, tone, undoHide }]);
    const timer = setTimeout(() => {
      toastTimers.current.delete(timer);
      setToasts((t) => t.filter((x) => x.id !== id));
    }, undoHide ? 8000 : 5000);
    toastTimers.current.add(timer);
  }, []);

  const prefsRef = useRef(prefs);
  const updatePrefs = useCallback((fn: (p: Prefs) => Prefs) => {
    const previous = prefsRef.current;
    const next = fn(previous);
    const saved = savePrefs(next, previous);
    prefsRef.current = next;
    setPrefs(next);
    return saved;
  }, []);

  const {
    store, statuses, list, scenes, allDevices, offlineDevices, loading, lastUpdated, listError, sceneError, loadAll,
    statusIds, historyDeviceCount, historyBg, historyBusy, historyError, historySaveError, historyFailures,
    changeHistoryBg, retryHistory, clearHistory, stop,
  } = useHomeData(prefs, intervalMin, initialList);
  const offline = offlineDevices.length > 0;
  const view = offline ? "history" : preferredView;
  const refreshStatus = store.refresh;
  const { run: runCommand, runGroup: runGroupCommand, runScene, busy } = useCommands(store, pushToast);
  useEffect(() => startAutoCheck(), []);
  const hasWork = useCallback(() => store.hasWork() || updateInProgress(), [store]);
  useIdleRelease(
    !!((loading && list) || busy.size || historyBusy || settingsOpen || groupEditor || roomEditor || assignId
      || history || menu || query || roomSelection),
    hasWork,
  );

  // ---------- デバイス一覧（非表示・並び順を反映） ----------

  const allRemotes = useMemo<RemoteItem[]>(() => (list?.infraredRemoteList ?? []).map(toRemoteItem), [list]);
  const groups = useMemo(() => sortByOrder(prefs.groups, (g) => g.id, prefs.order), [prefs.groups, prefs.order]);
  const allIds = useMemo(
    () => [
      ...allDevices.map((d) => d.deviceId),
      ...allRemotes.map((r) => r.deviceId),
      ...prefs.groups.map((g) => g.id),
      ...scenes.map((s) => s.sceneId),
    ],
    [allDevices, allRemotes, prefs.groups, scenes],
  );
  const deviceById = useMemo(() => new Map(allDevices.map((d) => [d.deviceId, d])), [allDevices]);
  const remoteById = useMemo(() => new Map(allRemotes.map((r) => [r.deviceId, r])), [allRemotes]);
  const groupById = useMemo(() => new Map(prefs.groups.map((g) => [g.id, g])), [prefs.groups]);
  const sceneById = useMemo(() => new Map(scenes.map((s) => [s.sceneId, s])), [scenes]);

  const hidden = useMemo(() => new Set(prefs.hidden), [prefs.hidden]);
  const favorites = useMemo(() => new Set(prefs.favorites), [prefs.favorites]);
  const devices = useMemo(
    () => sortByOrder(allDevices.filter((d) => !hidden.has(d.deviceId)), (d) => d.deviceId, prefs.order),
    [allDevices, hidden, prefs.order],
  );
  const remotes = useMemo(
    () => sortByOrder(allRemotes.filter((r) => !hidden.has(r.deviceId)), (r) => r.deviceId, prefs.order),
    [allRemotes, hidden, prefs.order],
  );
  const sortedScenes = useMemo(() => sortByOrder(scenes, (s) => s.sceneId, prefs.order), [scenes, prefs.order]);
  const roomByDevice = useMemo(() => roomLookup(prefs.rooms), [prefs.rooms]);
  const historyDevices = useMemo(() => offline
    ? sortByOrder(offlineDevices, (d) => d.deviceId, prefs.order)
    : devices.filter(isHistoryDevice), [devices, offline, offlineDevices, prefs.order]);

  const quick = useMemo(() => quickViews(devices, statuses, t), [devices, statuses, t]);

  const saveGroup = useCallback(
    (g: DeviceGroup) => {
      updatePrefs((p) => {
        const exists = p.groups.some((x) => x.id === g.id);
        return {
          ...p,
          groups: exists ? p.groups.map((x) => (x.id === g.id ? g : x)) : [...p.groups, g],
        };
      });
    },
    [updatePrefs],
  );

  const deleteGroup = useCallback(
    (id: string) => {
      updatePrefs((p) => ({
        ...p,
        groups: p.groups.filter((x) => x.id !== id),
        favorites: p.favorites.filter((x) => x !== id),
        order: p.order.filter((x) => x !== id),
      }));
    },
    [updatePrefs],
  );

  const toggleFavorite = useCallback((id: string) =>
    updatePrefs((p) => ({ ...p, favorites: toggleIn(p.favorites, id) })), [updatePrefs]);

  const unhide = (id: string, favoriteIndex = -1) => {
    setToasts((items) => items.filter((toast) => toast.undoHide?.deviceId !== id));
    if (!prefsRef.current.hidden.includes(id)) return;
    updatePrefs((p) => {
      const favorites = p.favorites.slice();
      if (favoriteIndex >= 0 && !favorites.includes(id)) favorites.splice(favoriteIndex, 0, id);
      return { ...p, favorites, hidden: p.hidden.filter((x) => x !== id) };
    });
  };

  const toggleSection = (v: View) => {
    const next = toggleIn(collapsed, v);
    setCollapsed(next);
    saveLocal("collapsed", next);
  };

  const changeView = (v: View) => {
    contentRef.current?.scrollTo(0, 0);
    setQuery("");
    setRoomSelection(null);
    setView(v);
    saveLocal("view", v);
  };

  const createRoom = () => setRoomEditor({});
  const assignRoom = (id: string) => {
    if (prefs.rooms.length) setAssignId(id);
    else setRoomEditor({ initialDeviceId: id });
  };
  const onSaveRoom = (room: Room, index: number) => {
    updatePrefs((p) => ({ ...p, rooms: saveRoom(p.rooms, room, index) }));
    if (!roomEditor?.room && view === "rooms") changeView("rooms");
    setRoomEditor(null);
    setQuery("");
  };
  const onDeleteRoom = (room: Room) => {
    updatePrefs((p) => ({ ...p, rooms: p.rooms.filter((r) => r.id !== room.id) }));
    setRoomEditor(null);
    setRoomSelection(null);
  };
  const monitor = {
    rooms: prefs.rooms,
    devices,
    remotes,
    statuses,
    attention: quick.attention,
    onSelect: (selection: RoomSelection) => {
      changeView("rooms");
      setRoomSelection(selection);
    },
    onEdit: (room: Room) => setRoomEditor({ room }),
    onHistory: (id: string, metric: Metric["id"]) => setHistory({ id, metric }),
    onReorder: (ids: string[]) => updatePrefs((p) => {
      const order = p.rooms.map((r) => r.id);
      return { ...p, rooms: sortByOrder(p.rooms, (r) => r.id, applyReorder(order, order, ids)) };
    }),
  };

  const changeInterval = (m: number) => {
    setIntervalMin(m);
    saveLocal("refreshMinutes", m);
  };

  const closeHistory = useCallback(() => setHistory(null), []);

  const reorder = useCallback(
    (next: string[]) => updatePrefs((p) => ({ ...p, order: applyReorder(p.order, allIds, next) })),
    [updatePrefs, allIds],
  );

  const logout = async () => {
    await api.clearCredentials();
    stop();
    clearDeviceCache();
    onLogout();
  };

  // ---------- キーボードショートカット ----------

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = isMac ? e.metaKey : e.ctrlKey;
      if (settingsOpen || groupEditor || roomEditor || assignId || history || e.isComposing) {
        if (mod && ["r", "f"].includes(e.key.toLowerCase())) e.preventDefault();
        return;
      }
      if (mod && e.key.toLowerCase() === "r") {
        e.preventDefault(); // WebView の再読み込みを防ぐ
        loadAll();
      } else if (mod && e.key.toLowerCase() === "f") {
        e.preventDefault();
        searchRef.current?.focus();
        searchRef.current?.select();
      } else if (mod && e.key === ",") {
        e.preventDefault();
        setSettingsOpen(true);
      } else if (e.key === "Escape" && document.activeElement === searchRef.current) {
        setQuery("");
        searchRef.current?.blur();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [loadAll, settingsOpen, groupEditor, roomEditor, assignId, history]);

  // ---------- 操作メニュー ----------

  const openMenu = useCallback((target: MenuTarget) => {
    setMenu((current) => current?.anchor === target.anchor ? null : target);
  }, []);
  const closeMenu = useCallback(() => setMenu(null), []);

  const menuItems = ({ id, ids }: MenuTarget): MenuEntry[] => {
    const index = ids.indexOf(id);
    const moves: MenuEntry[] = [];
    if (index > 0) moves.push({ label: t("menu.earlier"), icon: "up", onSelect: () => reorder(moveItem(ids, index, index - 1)) });
    if (index >= 0 && index < ids.length - 1) moves.push({ label: t("menu.later"), icon: "down", onSelect: () => reorder(moveItem(ids, index, index + 1)) });
    if (moves.length) moves.unshift("separator");
    const scene = sceneById.get(id);
    if (scene) return [{ label: t("menu.run"), icon: "play", onSelect: () => runScene(scene) }, ...moves];
    const group = groupById.get(id);
    if (group) {
      const fav = favorites.has(id);
      const memberIds = groupMembers(group.deviceIds, deviceById, hidden).map((d) => d.deviceId);
      const items: MenuEntry[] = [
        {
          label: fav ? t("menu.removeFav") : t("menu.addFav"),
          icon: "star",
          onSelect: () => toggleFavorite(id),
        },
        {
          label: t("grp.edit"),
          icon: "edit",
          onSelect: () => setGroupEditor({ group }),
        },
      ];
      if (memberIds.length) {
        items.push({ label: t("menu.refresh"), icon: "refresh", onSelect: () => refreshStatus(memberIds) });
      }
      items.push(...moves, "separator", {
        label: t("grp.delete"),
        icon: "trash",
        danger: true,
        onSelect: () => setGroupEditor({ group, deleting: true }),
      });
      return items;
    }
    const device = deviceById.get(id);
    const fav = favorites.has(id);
    const items: MenuEntry[] = [
      {
        label: fav ? t("menu.removeFav") : t("menu.addFav"),
        icon: "star",
        onSelect: () => toggleFavorite(id),
      },
    ];
    if (device && isHistoryDevice(device)) {
      items.push({ label: t("hist.open"), icon: "chart", onSelect: () => setHistory({ id }) });
    }
    items.push({ label: t("room.assign"), icon: "rooms", onSelect: () => assignRoom(id) });
    if (device && hasStatus(device)) {
      items.push({ label: t("menu.refresh"), icon: "refresh", onSelect: () => refreshStatus([id]) });
    }
    items.push(...moves, "separator", {
      label: t("menu.hide"),
      icon: "hide",
      onSelect: () => {
        const name = (device ?? remoteById.get(id))?.deviceName ?? "";
        const favoriteIndex = prefsRef.current.favorites.indexOf(id);
        updatePrefs((p) => ({ ...p, hidden: [...p.hidden, id], favorites: p.favorites.filter((x) => x !== id) }));
        pushToast(`${name} · ${t("home.hiddenToast")}`, "info", { deviceId: id, favoriteIndex });
      },
    });
    return items;
  };

  // ---------- 表示 ----------

  const q = query.trim();
  const match = useMemo(() => makeMatcher(q), [q]);
  const roomName = (id: string) => roomByDevice.get(id)?.name ?? "";
  const visibleDevices = q ? devices.filter((d) => match(d.deviceName, d.deviceType, t(viewKey(d.category)), roomName(d.deviceId))) : devices;
  const visibleRemotes = q ? remotes.filter((r) => match(r.deviceName, r.remoteType, t("view.remote"), roomName(r.deviceId))) : remotes;
  const visibleGroups = q ? groups.filter((g) => match(g.name, t("view.group"))) : groups;
  const visibleScenes = q ? sortedScenes.filter((s) => match(s.sceneName, t("view.scene"))) : sortedScenes;

  /** お気に入り（デバイス・リモコン・グループを保存順に混ぜて並べる） */
  const favoriteIds = useMemo(() => {
    const ids = [
      ...visibleDevices.map((x) => x.deviceId),
      ...visibleRemotes.map((x) => x.deviceId),
      ...visibleGroups.map((g) => g.id),
    ].filter((id) => favorites.has(id));
    return sortByOrder(ids, (id) => id, prefs.order);
  }, [visibleDevices, visibleRemotes, visibleGroups, favorites, prefs.order]);

  const counts = useMemo(() => {
    const c: Partial<Record<View, number>> = {
      all: devices.length + remotes.length,
      rooms: prefs.rooms.length,
      history: historyDevices.length,
      powered: quick.powered.size,
      attention: quick.attention.size,
      group: groups.length,
      scene: scenes.length,
      favorite: [
        ...devices.map((x) => x.deviceId),
        ...remotes.map((x) => x.deviceId),
        ...groups.map((g) => g.id),
      ].filter((id) => favorites.has(id)).length,
    };
    devices.forEach((d) => (c[d.category] = (c[d.category] ?? 0) + 1));
    if (remotes.length) c.remote = remotes.length;
    return c;
  }, [devices, remotes, groups, scenes, favorites, quick, prefs.rooms.length, historyDevices.length]);

  const renderTile = (id: string) => {
    const g = groupById.get(id);
    if (g) {
      const members = groupMembers(g.deviceIds, deviceById, hidden);
      return (
        <GroupCard
          group={g}
          members={members}
          statuses={statuses}
          busy={busy.has(id) || members.some((d) => busy.has(d.deviceId))}
          onRetry={(ids) => refreshStatus(ids)}
          favorite={favorites.has(id)}
          onFavorite={() => toggleFavorite(id)}
          onCommand={(targets, build) => runGroupCommand(id, targets, build)}
          onEdit={() => setGroupEditor({ group: g })}
        />
      );
    }
    const item = deviceById.get(id) ?? remoteById.get(id);
    return item ? (
      <ItemTile item={item} entry={statuses[id]} busy={busy.has(id)} favorite={favorites.has(id)}
        toggle={toggleFavorite} run={runCommand} refresh={refreshStatus} showHistory={setHistory} />
    ) : null;
  };

  const renderScene = (id: string) => {
    const s = sceneById.get(id);
    if (!s) return null;
    return (
      <>
        <button className={`scene ${sceneArt(s.sceneName)}`} disabled={busy.has(id)} onClick={() => runScene(s)} title={s.sceneName}>
          <span className="scene-icon">{busy.has(id) ? <Spinner /> : <Icon name="play" size={16} />}</span>
          <span className="scene-name">{s.sceneName}</span>
        </button>
        <MenuTrigger name={s.sceneName} scene />
      </>
    );
  };

  const grid = (ids: string[]) => (
    <SortableGrid ids={ids} renderItem={renderTile} onReorder={reorder} onContextMenu={openMenu} />
  );
  const sceneGrid = (ids: string[]) => (
    <SortableGrid ids={ids} renderItem={renderScene} onReorder={reorder} onContextMenu={openMenu} className="scene-grid" />
  );
  const sceneIds = visibleScenes.map((s) => s.sceneId);
  const groupIds = visibleGroups.map((g) => g.id);
  const idsOf = (cat: Category) =>
    cat === "remote"
      ? visibleRemotes.map((r) => r.deviceId)
      : visibleDevices.filter((d) => d.category === cat).map((d) => d.deviceId);

  const noMatch = (
    <Empty icon="search" text={t("home.noMatch")}>
      <button className="pill" onClick={() => setQuery("")}>{t("home.clearSearch")}</button>
    </Empty>
  );
  const historyDevice = history ? historyDevices.find((d) => d.deviceId === history.id) : undefined;
  const assignDevice = assignId ? deviceById.get(assignId) ?? remoteById.get(assignId) : undefined;
  // 一覧の更新で対象がなくなった場合も、ショートカットや待機時の解放を止め続けない。
  useEffect(() => {
    if (!list && !listError) return;
    if (history && !historyDevice) setHistory(null);
    if (assignId && !assignDevice) setAssignId(null);
  }, [list, listError, history, historyDevice, assignId, assignDevice]);
  const writeFailures = historyDevices.filter((d) => historyFailures.includes(d.deviceId));
  const recordingWarning = historyError != null ? (
    <div className="refresh-warning write-warning" role="alert">
      <Icon name="alert" size={16} />
      <span>{err(historyError)}</span>
      <button className="pill" disabled={historyBusy} onClick={retryHistory}>{t("upd.retry")}</button>
    </div>
  ) : writeFailures.length ? (
    <div className="refresh-warning write-warning" role="alert">
      <Icon name="alert" size={16} />
      <span>{t("hist.writeFailed", { names: writeFailures.map((d) => d.deviceName).join(lang === "ja" ? "、" : ", ") })}</span>
      {!offline && <button className="pill" disabled={writeFailures.some((d) => statuses[d.deviceId]?.loading)}
        onClick={() => refreshStatus(writeFailures.map((d) => d.deviceId))}>{t("hist.retryWrite")}</button>}
    </div>
  ) : null;
  const homeRooms = prefs.rooms.filter((r) => match(r.name));
  const createGroup = () => setGroupEditor({});
  let content;
  if (!list && !offline && loading) {
    content = <SkeletonGrid />;
  } else if (!list && !offline) {
    content = (
      <Empty icon="alert" text={listError ? err(listError) : t("home.unavailable")}>
        <button className="pill" onClick={loadAll}>{t("upd.retry")}</button>
      </Empty>
    );
  } else if (view === "history") {
    content = (
      <HistoryOverview devices={historyDevices} rooms={roomByDevice} matches={match} noMatch={noMatch} onOpen={setHistory} />
    );
  } else if (view === "all") {
    const sections = homeSections(sceneIds, q ? [] : favoriteIds, [
      { view: "group", ids: groupIds },
      ...CATEGORY_ORDER.map((cat) => ({ view: cat, ids: idsOf(cat) })),
    ]);
    content = (
      <>
        {!q && <SummaryChips devices={devices} statuses={statuses} onSelect={changeView} />}
        {!q && <RetryFailed ids={[...quick.failed]} statuses={statuses} retry={refreshStatus} />}
        {!!homeRooms.length && (
          <section className="section">
            <div className="section-head room-heading">
              <h3>
                {q ? t("view.rooms") : (
                  <button aria-expanded={!collapsed.includes("rooms")} onClick={() => toggleSection("rooms")}>
                    {t("view.rooms")}<Icon name="down" size={15} />
                  </button>
                )}
              </h3>
              <span className="room-trend-label"><Icon name="chart" size={14} />{t("room.trend")}</span>
              <button className="pill" onClick={() => changeView("rooms")}>
                <Icon name="rooms" size={14} />{t("room.manage")}
              </button>
            </div>
            {(q || !collapsed.includes("rooms")) && (
              <Suspense fallback={<Spinner />}><RoomOverview {...monitor} rooms={homeRooms} /></Suspense>
            )}
          </section>
        )}
        {sections.map(({ view: section, ids }) => {
          const expanded = !!q || !collapsed.includes(section);
          const label = t(viewKey(section));
          return (
            <section className="section" key={section}>
              <div className="section-head">
                <h3>
                  {q ? label : (
                    <button aria-expanded={expanded} onClick={() => toggleSection(section)}>
                      {label}
                      <Icon name="down" size={15} />
                    </button>
                  )}
                </h3>
                {section === "group" && (
                  <button className="pill" onClick={createGroup}>
                    <Icon name="plus" size={13} />
                    {t("grp.create")}
                  </button>
                )}
              </div>
              {expanded && (section === "scene" ? sceneGrid(ids) : grid(ids))}
            </section>
          );
        })}
        {!sections.length && !homeRooms.length && (q ? noMatch : <Empty icon="grid" text={t("home.noDevices")} />)}
      </>
    );
  } else if (view === "rooms") {
    const ids = sortByOrder([...visibleDevices, ...visibleRemotes], (d) => d.deviceId, prefs.order).map((d) => d.deviceId);
    content = (
      <Rooms
        {...monitor}
        selection={roomSelection}
        searching={!!q}
        matches={match}
        deviceIds={ids}
        unassigned={[...devices, ...remotes].filter((d) => !roomByDevice.has(d.deviceId))}
        onBack={() => changeView("rooms")}
        onCreate={createRoom}
        onAssign={assignRoom}
        grid={grid}
        noMatch={noMatch}
      />
    );
  } else if (view === "scene") {
    content = sceneIds.length ? sceneGrid(sceneIds) : q ? noMatch : <Empty icon="sparkles" text={t("home.noScenes")} />;
  } else if (view === "group") {
    content = groupIds.length ? grid(groupIds) : q ? noMatch : (
      <Empty icon="layers" text={t("home.noGroups")}>
        <button className="primary-btn compact" onClick={createGroup}>
          <Icon name="plus" size={14} />
          {t("grp.create")}
        </button>
      </Empty>
    );
  } else if (view === "favorite") {
    content = favoriteIds.length ? grid(favoriteIds) : q ? noMatch : <Empty icon="star" text={t("home.noFavorites")} />;
  } else if (view === "attention" || view === "powered") {
    const ids = visibleDevices.map((d) => d.deviceId).filter((id) => quick[view].has(id));
    content = ids.length ? (view === "attention"
      ? <Attention ids={ids} quick={quick} statuses={statuses} retry={refreshStatus} grid={grid} />
      : grid(ids)) : loading ? <SkeletonGrid /> : q ? noMatch : (
      <Empty icon={view === "attention" ? "check" : "power"} text={t(view === "attention" ? "home.noAttention" : "home.noPowered")} />
    );
  } else {
    const ids = idsOf(view);
    content = ids.length ? grid(ids) : q ? noMatch : <Empty icon={VIEWS.find((v) => v.id === view)?.icon ?? "grid"} text={t("home.emptyCategory")} />;
  }

  const hiddenItems = prefs.hidden
    .map((id) => {
      const d = deviceById.get(id);
      const r = remoteById.get(id);
      return d ? { id, name: d.deviceName } : r ? { id, name: r.deviceName } : null;
    })
    .filter((x): x is { id: string; name: string } => !!x);

  const navButton = ({ id, icon }: (typeof VIEWS)[number]) => (
    <button
      key={id}
      className={`nav-item nav-${id}${id === "attention" && counts[id] ? " has-alert" : ""}${view === id ? " active" : ""}`}
      aria-current={view === id ? "page" : undefined}
      title={t(viewKey(id))}
      onClick={() => changeView(id)}
    >
      <Icon name={icon} size={17} />
      <span className="nav-label">{t(viewKey(id))}</span>
      <span className="nav-count">{counts[id] ?? 0}</span>
    </button>
  );
  const categories = VIEWS.filter((v) => isCategory(v.id) && counts[v.id]);
  return (
    <div className="app">
      <aside className="sidebar">
        <WindowControls placement="left" />
        <div className="brand" data-tauri-drag-region>
          <img src="/app-icon.svg" width={30} height={30} alt="" />
          Switchbotter
        </div>
        <nav className="nav">
          {shortcuts.filter((v) => !offline || v.id === "history").map(navButton)}
          {categories.length > 0 && <div className="nav-heading">{t("home.devices")}</div>}
          {categories.map(navButton)}
        </nav>
        <div className="sidebar-footer">
          <button className="nav-item" onClick={() => setSettingsOpen(true)}>
            <Icon name="gear" size={16} />
            <span className="nav-label">{t("set.title")}</span>
          </button>
        </div>
      </aside>

      <main className="main">
        <header className="toolbar" data-tauri-drag-region>
          <div className="toolbar-title" data-tauri-drag-region>
            <h2 data-tauri-drag-region>{t(viewKey(view))}</h2>
            <span className="muted" data-tauri-drag-region>
              {lastUpdated
                ? t("home.lastUpdated", { time: lastUpdated.toLocaleTimeString(lang, { hour: "2-digit", minute: "2-digit" }) })
                : ""}
            </span>
          </div>
          <div className="search">
            <Icon name="search" size={14} />
            <input
              ref={searchRef}
              aria-label={t("home.search")}
              title={t("home.searchHint")}
              placeholder={t("home.search")}
              value={query}
              onChange={(e) => {
                contentRef.current?.scrollTo(0, 0);
                setQuery(e.target.value);
              }}
            />
            {!query && <kbd>{isMac ? "⌘F" : "Ctrl F"}</kbd>}
            {query && (
              <button className="search-clear" onClick={() => setQuery("")} aria-label={t("home.clearSearch")}>
                ×
              </button>
            )}
          </div>
          {view !== "history" && view !== "scene" && (view !== "rooms" || roomSelection) && (
            <div className="layout-picker">
              {(["grid", "list"] as const).map((mode) => (
                <button
                  key={mode}
                  className="toolbar-btn"
                  title={t(mode === "grid" ? "home.grid" : "home.list")}
                  aria-pressed={layout === mode}
                  onClick={() => {
                    setLayout(mode);
                    saveLocal("layout", mode);
                  }}
                >
                  <Icon name={mode} size={17} />
                </button>
              ))}
            </div>
          )}
          {view !== "history" && <button
            className="toolbar-btn"
            title={t(view === "rooms" ? "room.create" : "grp.create")}
            onClick={view === "rooms" ? createRoom : createGroup}
          >
            <Icon name="plus" size={16} />
          </button>}
          <button
            className="toolbar-btn"
            title={t("home.refreshAll", { key: isMac ? "⌘R" : "Ctrl+R" })}
            disabled={loading}
            onClick={loadAll}
          >
            {loading ? <Spinner /> : <Icon name="refresh" size={16} />}
          </button>
          <WindowControls placement="right" />
        </header>
        {!settingsOpen && <StorageWarning />}
        <div className={`content layout-${layout}`} ref={contentRef}>
          {!settingsOpen && recordingWarning}
          {(list || offline) && (listError != null || sceneError != null) && (
            <div className="refresh-warning" role="alert">
              <Icon name="alert" size={16} />
              <span>{t(offline ? "compare.offline" : listError ? "home.devicesFailed" : "home.scenesFailed")} {err(listError ?? sceneError)}</span>
              <button className="pill" disabled={loading} onClick={loadAll}>{t("upd.retry")}</button>
            </div>
          )}
          <Suspense fallback={<Spinner />}>{content}</Suspense>
        </div>
      </main>

      {menu && <ContextMenu target={menu} items={menuItems(menu)} onClose={closeMenu} />}

      <div className="toasts" aria-live="polite">
        <UpdateBanner />
        {toasts.map(({ id, tone, text, undoHide }) => (
          <div key={id} className={`toast ${tone}`}>
            <span>{text}</span>
            {undoHide && <button type="button" onClick={() => unhide(undoHide.deviceId, undoHide.favoriteIndex)}>
              {t("home.undo")}
            </button>}
          </div>
        ))}
      </div>

      <Suspense fallback={null}>
        {historyDevice && (
          <HistorySheet
            key={historyDevice.deviceId}
            device={historyDevice}
            initialMetric={history?.metric}
            initialRange={history?.range}
            background={historyBg}
            onClose={closeHistory}
          />
        )}

        {roomEditor && (
          <RoomEditor
            {...roomEditor}
            rooms={prefs.rooms}
            devices={devices}
            remotes={remotes}
            statuses={statuses}
            onSave={onSaveRoom}
            onDelete={onDeleteRoom}
            onClose={() => setRoomEditor(null)}
          />
        )}
        {assignDevice && (
          <AssignRoom
            device={assignDevice}
            rooms={prefs.rooms}
            onMove={(to) => {
              updatePrefs((p) => ({ ...p, rooms: moveDevice(p.rooms, assignDevice.deviceId, to) }));
              setAssignId(null);
            }}
            onCreate={() => {
              setRoomEditor({ initialDeviceId: assignDevice.deviceId });
              setAssignId(null);
            }}
            onClose={() => setAssignId(null)}
          />
        )}

        {groupEditor && (
          <GroupEditor
            {...groupEditor}
            groups={groups}
            devices={devices}
            statuses={statuses}
            roomName={roomName}
            onSave={saveGroup}
            onDelete={deleteGroup}
            onClose={() => setGroupEditor(null)}
          />
        )}

        {settingsOpen && <Settings
          interval={intervalMin}
          statusDeviceCount={statusIds.length}
          historyDeviceCount={historyDeviceCount}
          historyBackground={historyBg}
          historyBusy={historyBusy}
          historySaveError={historySaveError}
          recordingWarning={recordingWarning}
          onHistoryBackgroundChange={changeHistoryBg}
          onClearHistory={clearHistory}
          hiddenItems={hiddenItems}
          onIntervalChange={changeInterval}
          onUnhide={unhide}
          onResetOrder={() => updatePrefs((p) => ({ ...p, order: [] }))}
          onLogout={logout}
          onClose={() => setSettingsOpen(false)}
        />}
      </Suspense>
    </div>
  );
}

function Empty({ text, icon, children }: { text: string; icon: Parameters<typeof Icon>[0]["name"]; children?: ReactNode }) {
  return (
    <div className="empty">
      <div className="empty-icon">
        <Icon name={icon} size={26} />
      </div>
      <p>{text}</p>
      {children}
    </div>
  );
}

function SkeletonGrid() {
  return (
    <>
      <div className="skeleton-chips">
        {Array.from({ length: 4 }, (_, i) => (
          <div key={i} className="skeleton-chip shimmer" />
        ))}
      </div>
      <div className="grid">
        {Array.from({ length: 8 }, (_, i) => (
          <div key={i} className="tile skeleton">
            <div className="skeleton-circle shimmer" />
            <div className="skeleton-bar shimmer" style={{ width: "60%" }} />
            <div className="skeleton-bar shimmer" style={{ width: "35%" }} />
          </div>
        ))}
      </div>
    </>
  );
}
