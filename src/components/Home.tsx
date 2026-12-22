import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { listen } from "@tauri-apps/api/event";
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
  hasStatus,
  toDeviceItem,
  toRemoteItem,
  viewKey,
  VIEWS,
  type Category,
  type DeviceItem,
  type StatusEntry,
  type RemoteItem,
  type View,
} from "../devices";
import { historyIds, isHistoryDevice } from "../history";
import { homeSections, quickViews, sceneArt, statusQueue } from "../home";
import { useI18n } from "../i18n";
import { applyReorder, CACHE, loadPrefs, savePrefs, sortByOrder, toggleIn, type DeviceGroup, type Prefs } from "../prefs";
import { startAutoCheck } from "../updater";
import { ContextMenu, type MenuEntry } from "./ContextMenu";
import { Spinner } from "./Controls";
import { DeviceCard } from "./DeviceCard";
import { GroupCard, type GroupCommandBuilder } from "./GroupCard";
import { GroupEditor } from "./GroupEditor";
import { HistorySheet } from "./HistorySheet";
import { Icon } from "./Icon";
import { RemoteCard } from "./RemoteCard";
import { Settings } from "./Settings";
import { SortableGrid } from "./SortableGrid";
import { SummaryChips } from "./SummaryChips";
import { UpdateBanner } from "./UpdateBanner";
import { WindowControls } from "./WindowControls";

interface Toast {
  id: number;
  text: string;
  tone: "error" | "info";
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
const normalize = (text: string) => text.normalize("NFKC").toLowerCase();

export function Home({ onLogout }: { onLogout: () => void }) {
  const { t, err, lang } = useI18n();
  // メモ化した関数から最新の翻訳を参照するため
  const errRef = useRef(err);
  errRef.current = err;
  const [list, setList] = useState<DeviceList | null>(null);
  const [scenes, setScenes] = useState<Scene[]>([]);
  const [statuses, setStatuses] = useState<Record<string, StatusEntry>>({});
  const [busy, setBusy] = useState<Record<string, boolean>>({});
  const [view, setView] = useState<View>(() => loadLocal<View>("view", "all"));
  const [query, setQuery] = useState("");
  const [layout, setLayout] = useState<"grid" | "list">(() =>
    !inTauri && new URLSearchParams(location.search).has("list") ? "list" : loadLocal("layout", "grid"),
  );
  const [collapsed, setCollapsed] = useState(() => loadLocal<View[]>("collapsed", []));
  const contentRef = useRef<HTMLDivElement>(null);
  const refreshing = useRef(false);
  const [loading, setLoading] = useState(true);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  // デモモード（ブラウザ）では #settings で設定を開いた状態にできる（UI 確認用）
  const [settingsOpen, setSettingsOpen] = useState(() => !inTauri && location.hash === "#settings");
  const [intervalMin, setIntervalMin] = useState<number>(() => loadLocal("refreshMinutes", 5));
  const [prefs, setPrefs] = useState<Prefs>(loadPrefs);
  const [menu, setMenu] = useState<{ x: number; y: number; id: string } | null>(null);
  const [groupEditor, setGroupEditor] = useState<{ open: boolean; group: DeviceGroup | null }>({ open: false, group: null });
  const [historyBg, setHistoryBg] = useState(() => loadLocal("historyBackground", false));
  const [historyId, setHistoryId] = useState<string | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const toastId = useRef(0);
  const searchRef = useRef<HTMLInputElement>(null);

  const pushToast = useCallback((text: string, tone: Toast["tone"] = "error") => {
    const id = ++toastId.current;
    setToasts((t) => [...t, { id, text, tone }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 5000);
  }, []);

  const updatePrefs = useCallback((fn: (p: Prefs) => Prefs) => {
    setPrefs((p) => {
      const next = fn(p);
      savePrefs(next);
      return next;
    });
  }, []);

  // ---------- デバイス一覧（非表示・並び順を反映） ----------

  const allDevices = useMemo<DeviceItem[]>(() => (list?.deviceList ?? []).map(toDeviceItem), [list]);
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

  const statusIds = useMemo(() => statusQueue(allDevices, prefs), [allDevices, prefs]);
  const quick = useMemo(() => quickViews(devices, statuses, t), [devices, statuses, t]);

  // ---------- データ取得 ----------

  /**
   * 操作後の「反映待ち」状態。クラウドの状態は実機より遅れて更新されるため、
   * 取得した状態が操作内容と食い違う間は操作内容を優先して表示する。
   */
  const pendingRef = useRef<Record<string, { patch: Status; seq: number; until: number }>>({});
  const seqRef = useRef(0);

  const applyPending = (id: string, data: Status): Status => {
    const p = pendingRef.current[id];
    if (!p) return data;
    const settled = Object.entries(p.patch).every(([k, v]) => data[k] === v);
    if (settled || Date.now() > p.until) {
      delete pendingRef.current[id];
      return data;
    }
    return { ...data, ...p.patch };
  };

  /** 指定デバイスのステータスを同時3件ずつ取得する */
  const refreshStatus = useCallback(async (ids: string[]) => {
    setStatuses((s) => {
      const next = { ...s };
      ids.forEach((id) => (next[id] = { ...next[id], loading: true }));
      return next;
    });
    const queue = [...ids];
    const worker = async () => {
      while (queue.length) {
        const id = queue.shift()!;
        try {
          const data = applyPending(id, await api.getStatus(id));
          setStatuses((s) => ({ ...s, [id]: { data, loading: false } }));
        } catch (e) {
          // エラーは表示時に翻訳する（言語を切り替えても追従するように）
          setStatuses((s) => ({ ...s, [id]: { ...s[id], loading: false, error: e } }));
        }
      }
    };
    await Promise.all([worker(), worker(), worker()]);
  }, []);

  const loadAll = useCallback(async () => {
    if (refreshing.current) return;
    refreshing.current = true;
    setLoading(true);
    try {
      // シーン一覧の応答を待たずにステータスの取得を始める。
      await Promise.all([
        api.getDevices().then(async (l) => {
          setList(l);
          const items = l.deviceList.map(toDeviceItem);
          const p = loadPrefs();
          // 最初の取得から記録できるように、先に対象を伝える（失敗しても表示は続ける）
          await api.configureHistory(loadLocal("historyBackground", false), historyIds(items, p)).catch(() => {});
          await refreshStatus(statusQueue(items, p));
          setLastUpdated(new Date());
        }),
        api.getScenes().then(setScenes).catch((e) => pushToast(errRef.current(e))),
      ]);
    } catch (e) {
      pushToast(errRef.current(e));
    } finally {
      refreshing.current = false;
      setLoading(false);
    }
  }, [refreshStatus, pushToast]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  // アップデートの自動確認（起動後と6時間ごと）
  useEffect(() => startAutoCheck(), []);

  // 自動更新（ウィンドウが隠れている間は API を消費しない）
  const lastRef = useRef<number>(0);
  useEffect(() => {
    lastRef.current = lastUpdated?.getTime() ?? 0;
  }, [lastUpdated]);
  useEffect(() => {
    if (!intervalMin || !statusIds.length) return;
    const ms = intervalMin * 60_000;
    const tick = async () => {
      if (refreshing.current || document.hidden || Date.now() - lastRef.current < ms - 1000) return;
      refreshing.current = true;
      setLoading(true);
      try {
        await refreshStatus(statusIds);
        setLastUpdated(new Date());
      } finally {
        refreshing.current = false;
        setLoading(false);
      }
    };
    const timer = setInterval(tick, 30_000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [intervalMin, statusIds, refreshStatus]);

  // クイックパネル用にキャッシュを書き出す
  useEffect(() => {
    if (list) saveLocal(CACHE.list, list);
  }, [list]);
  useEffect(() => {
    saveLocal(CACHE.scenes, scenes);
  }, [scenes]);
  useEffect(() => {
    const t = setTimeout(() => {
      const data: Record<string, Status> = {};
      Object.entries(statuses).forEach(([id, e]) => e.data && (data[id] = e.data));
      saveLocal(CACHE.statuses, { at: lastRef.current || Date.now(), data });
    }, 500);
    return () => clearTimeout(t);
  }, [statuses]);

  // ---------- 操作 ----------

  /** コマンド成功後の処理：楽観的な反映と、クラウドへの反映確認 */
  const afterCommand = useCallback(
    (id: string, patch: Status | undefined, physical: boolean) => {
      if (patch) {
        setStatuses((s) => ({ ...s, [id]: { ...s[id], error: undefined, data: { ...s[id]?.data, ...patch } } }));
      }
      if (!physical) return;
      const seq = ++seqRef.current;
      if (patch) pendingRef.current[id] = { patch, seq, until: Date.now() + 30_000 };
      // 4秒後に確認し、まだクラウドに反映されていなければ12秒後に再確認する
      setTimeout(async () => {
        if (patch && pendingRef.current[id]?.seq !== seq) return; // 新しい操作が来ていれば任せる
        await refreshStatus([id]);
        if (!patch || pendingRef.current[id]?.seq !== seq) return; // 反映済み
        setTimeout(() => {
          if (pendingRef.current[id]?.seq !== seq) return;
          // 最終確認はサーバーの値をそのまま表示する（操作が実際に失敗していた場合に戻すため）
          delete pendingRef.current[id];
          refreshStatus([id]);
        }, 8000);
      }, 4000);
    },
    [refreshStatus],
  );

  // クイックパネルでの操作を受け取る
  const afterCommandRef = useRef(afterCommand);
  afterCommandRef.current = afterCommand;
  useEffect(() => {
    if (!inTauri) return;
    let unlisten: (() => void) | undefined;
    let disposed = false;
    listen<DeviceCommandEvent>("device-command", (e) =>
      afterCommandRef.current(e.payload.id, e.payload.patch, e.payload.physical),
    ).then((f) => (disposed ? f() : (unlisten = f)));
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  const runCommand = useCallback(
    async (id: string, command: string, parameter: unknown = "default", commandType = "command", patch?: Status, physical = true) => {
      setBusy((b) => ({ ...b, [id]: true }));
      try {
        await api.sendCommand(id, command, parameter, commandType);
        afterCommand(id, patch, physical);
        return true;
      } catch (e) {
        pushToast(errRef.current(e));
        return false;
      } finally {
        setBusy((b) => ({ ...b, [id]: false }));
      }
    },
    [afterCommand, pushToast],
  );

  const runGroupCommand = useCallback(
    async (groupId: string, targets: DeviceItem[], build: GroupCommandBuilder) => {
      const jobs = targets
        .map((d) => ({ d, cmd: build(d, statuses[d.deviceId]?.data ?? {}) }))
        .filter((x): x is { d: DeviceItem; cmd: NonNullable<ReturnType<GroupCommandBuilder>> } => !!x.cmd);
      if (!jobs.length) return;

      setBusy((b) => {
        const next = { ...b, [groupId]: true };
        jobs.forEach(({ d }) => (next[d.deviceId] = true));
        return next;
      });
      let firstError: unknown;
      try {
        await Promise.all(
          jobs.map(async ({ d, cmd }) => {
            try {
              await api.sendCommand(d.deviceId, cmd.command, cmd.parameter ?? "default", "command");
              afterCommand(d.deviceId, cmd.patch, true);
            } catch (e) {
              if (firstError === undefined) firstError = e;
            }
          }),
        );
        if (firstError !== undefined) pushToast(errRef.current(firstError));
      } finally {
        setBusy((b) => {
          const next = { ...b, [groupId]: false };
          jobs.forEach(({ d }) => (next[d.deviceId] = false));
          return next;
        });
      }
    },
    [statuses, afterCommand, pushToast],
  );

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

  const runScene = async (scene: Scene) => {
    setBusy((b) => ({ ...b, [scene.sceneId]: true }));
    try {
      await api.executeScene(scene.sceneId);
      pushToast(t("home.sceneDone", { name: scene.sceneName }), "info");
    } catch (e) {
      pushToast(err(e));
    } finally {
      setBusy((b) => ({ ...b, [scene.sceneId]: false }));
    }
  };

  const toggleFavorite = (id: string) =>
    updatePrefs((p) => ({ ...p, favorites: toggleIn(p.favorites, id) }));

  const toggleSection = (v: View) => {
    const next = toggleIn(collapsed, v);
    setCollapsed(next);
    saveLocal("collapsed", next);
  };

  const changeView = (v: View) => {
    contentRef.current?.scrollTo(0, 0);
    setQuery("");
    setView(v);
    saveLocal("view", v);
  };

  const changeInterval = (m: number) => {
    setIntervalMin(m);
    saveLocal("refreshMinutes", m);
  };

  // 非表示・再表示したデバイスを、記録の対象に反映する
  const historyTargets = useMemo(() => historyIds(allDevices, prefs), [allDevices, prefs]);
  const targetsKey = [...historyTargets].sort().join();
  useEffect(() => {
    if (list) api.configureHistory(loadLocal("historyBackground", false), historyTargets).catch(() => {});
    // 並び順だけの変化では呼ばない
  }, [targetsKey]);

  const changeHistoryBg = async (v: boolean) => {
    try {
      await api.configureHistory(v, historyTargets);
      setHistoryBg(v);
      saveLocal("historyBackground", v);
    } catch (e) {
      pushToast(err(e));
    }
  };

  const clearHistory = async () => {
    try {
      await api.clearHistory();
      pushToast(t("hist.cleared"), "info");
    } catch (e) {
      pushToast(err(e));
    }
  };
  const closeHistory = useCallback(() => setHistoryId(null), []);

  const reorder = useCallback(
    (next: string[]) => updatePrefs((p) => ({ ...p, order: applyReorder(p.order, allIds, next) })),
    [updatePrefs, allIds],
  );

  const logout = async () => {
    try {
      await api.clearCredentials();
      onLogout();
    } catch (e) {
      pushToast(err(e));
    }
  };

  // ---------- キーボードショートカット ----------

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = isMac ? e.metaKey : e.ctrlKey;
      if (settingsOpen || groupEditor.open || historyId || e.isComposing) {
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
  }, [loadAll, settingsOpen, groupEditor.open, historyId]);

  // ---------- 右クリックメニュー ----------

  const openMenu = useCallback((id: string, e: MouseEvent) => {
    e.preventDefault();
    setMenu({ x: e.clientX, y: e.clientY, id });
  }, []);
  const closeMenu = useCallback(() => setMenu(null), []);

  const menuItems = (id: string): MenuEntry[] => {
    const scene = sceneById.get(id);
    if (scene) return [{ label: t("menu.run"), icon: "play", onSelect: () => runScene(scene) }];
    const group = groupById.get(id);
    if (group) {
      const fav = favorites.has(id);
      const memberIds = group.deviceIds.filter((did) => {
        const d = deviceById.get(did);
        return d && hasStatus(d);
      });
      const items: MenuEntry[] = [
        {
          label: fav ? t("menu.removeFav") : t("menu.addFav"),
          icon: "star",
          onSelect: () => toggleFavorite(id),
        },
        {
          label: t("grp.edit"),
          icon: "edit",
          onSelect: () => setGroupEditor({ open: true, group }),
        },
      ];
      if (memberIds.length) {
        items.push({ label: t("menu.refresh"), icon: "refresh", onSelect: () => refreshStatus(memberIds) });
      }
      items.push("separator", {
        label: t("grp.delete"),
        icon: "trash",
        danger: true,
        onSelect: () => deleteGroup(id),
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
      items.push({ label: t("hist.open"), icon: "chart", onSelect: () => setHistoryId(id) });
    }
    if (device && hasStatus(device)) {
      items.push({ label: t("menu.refresh"), icon: "refresh", onSelect: () => refreshStatus([id]) });
    }
    items.push("separator", {
      label: t("menu.hide"),
      icon: "hide",
      onSelect: () => {
        updatePrefs((p) => ({ ...p, hidden: [...p.hidden, id], favorites: p.favorites.filter((x) => x !== id) }));
        pushToast(t("home.hiddenToast"), "info");
      },
    });
    return items;
  };

  // ---------- 表示 ----------

  const q = normalize(query.trim());
  const match = (...fields: string[]) => !q || fields.some((field) => normalize(field).includes(q));
  const visibleDevices = devices.filter((d) => match(d.deviceName, d.deviceType, t(viewKey(d.category))));
  const visibleRemotes = remotes.filter((r) => match(r.deviceName, r.remoteType, t("view.remote")));
  const visibleGroups = groups.filter((g) => match(g.name, t("view.group")));
  const visibleScenes = sortedScenes.filter((s) => match(s.sceneName, t("view.scene")));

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
  }, [devices, remotes, groups, scenes, favorites, quick]);

  const renderTile = (id: string) => {
    const g = groupById.get(id);
    if (g) {
      const members = g.deviceIds
        .map((did) => deviceById.get(did))
        .filter((d): d is DeviceItem => !!d);
      return (
        <GroupCard
          group={g}
          members={members}
          statuses={statuses}
          busy={!!busy[id]}
          favorite={favorites.has(id)}
          onFavorite={() => toggleFavorite(id)}
          onCommand={(targets, build) => runGroupCommand(id, targets, build)}
          onEdit={() => setGroupEditor({ open: true, group: g })}
        />
      );
    }
    const d = deviceById.get(id);
    if (d) {
      return (
        <DeviceCard
          device={d}
          entry={statuses[id]}
          onRetry={() => refreshStatus([id])}
          busy={!!busy[id]}
          favorite={favorites.has(id)}
          onFavorite={() => toggleFavorite(id)}
          onCommand={(cmd, param, patch, type) => runCommand(id, cmd, param, type, patch, true)}
          onHistory={() => setHistoryId(id)}
        />
      );
    }
    const r = remoteById.get(id);
    if (r) {
      return (
        <RemoteCard
          remote={r}
          busy={!!busy[id]}
          favorite={favorites.has(id)}
          onFavorite={() => toggleFavorite(id)}
          onCommand={(cmd, param, type) => runCommand(id, cmd, param, type, undefined, false)}
        />
      );
    }
    return null;
  };

  const renderScene = (id: string) => {
    const s = sceneById.get(id);
    if (!s) return null;
    return (
      <button className={`scene ${sceneArt(s.sceneName)}`} disabled={busy[id]} onClick={() => runScene(s)} title={s.sceneName}>
        <span className="scene-icon">{busy[id] ? <Spinner /> : <Icon name="play" size={16} />}</span>
        <span className="scene-name">{s.sceneName}</span>
      </button>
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
  const historyDevice = historyId ? deviceById.get(historyId) : undefined;
  const createGroup = () => setGroupEditor({ open: true, group: null });
  let content;
  if (!list && loading) {
    content = <SkeletonGrid />;
  } else if (!list) {
    content = (
      <Empty icon="alert" text={t("home.unavailable")}>
        <button className="pill" onClick={loadAll}>{t("upd.retry")}</button>
      </Empty>
    );
  } else if (view === "all") {
    const sections = homeSections(sceneIds, q ? [] : favoriteIds, [
      { view: "group", ids: groupIds },
      ...CATEGORY_ORDER.map((cat) => ({ view: cat, ids: idsOf(cat) })),
    ]);
    content = (
      <>
        {!q && <SummaryChips devices={devices} statuses={statuses} onSelect={changeView} />}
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
        {!sections.length && (q ? noMatch : <Empty icon="grid" text={t("home.noDevices")} />)}
      </>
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
    content = ids.length ? grid(ids) : loading ? <SkeletonGrid /> : q ? noMatch : (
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
          {shortcuts.map(navButton)}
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
          {view !== "scene" && (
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
          <button
            className="toolbar-btn"
            title={t("grp.create")}
            onClick={createGroup}
          >
            <Icon name="plus" size={16} />
          </button>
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
        <div className={`content layout-${layout}`} ref={contentRef}>{content}</div>
      </main>

      {menu && <ContextMenu x={menu.x} y={menu.y} items={menuItems(menu.id)} onClose={closeMenu} />}

      <div className="toasts" aria-live="polite">
        <UpdateBanner />
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.tone}`}>
            {t.text}
          </div>
        ))}
      </div>

      {historyDevice && (
        <HistorySheet
          key={historyDevice.deviceId}
          device={historyDevice}
          background={historyBg}
          reloadKey={statuses[historyDevice.deviceId]?.data}
          onClose={closeHistory}
        />
      )}

      <GroupEditor
        open={groupEditor.open}
        group={groupEditor.group}
        devices={allDevices}
        onSave={saveGroup}
        onDelete={deleteGroup}
        onClose={() => setGroupEditor({ open: false, group: null })}
      />

      <Settings
        open={settingsOpen}
        interval={intervalMin}
        statusDeviceCount={statusIds.length}
        historyDeviceCount={historyTargets.length}
        historyBackground={historyBg}
        onHistoryBackgroundChange={changeHistoryBg}
        onClearHistory={clearHistory}
        hiddenItems={hiddenItems}
        onIntervalChange={changeInterval}
        onUnhide={(id) => {
          updatePrefs((p) => ({ ...p, hidden: p.hidden.filter((x) => x !== id) }));
          const d = deviceById.get(id);
          if (d && hasStatus(d)) refreshStatus([id]);
        }}
        onResetOrder={() => {
          updatePrefs((p) => ({ ...p, order: [] }));
          pushToast(t("home.orderReset"), "info");
        }}
        onLogout={logout}
        onClose={() => setSettingsOpen(false)}
      />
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
