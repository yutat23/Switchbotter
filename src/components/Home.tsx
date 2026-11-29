import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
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
  remoteKindOf,
  toDeviceItem,
  toRemoteItem,
  viewKey,
  VIEWS,
  type Category,
  type DeviceItem,
  type RemoteItem,
  type View,
} from "../devices";
import { useI18n } from "../i18n";
import { applyReorder, CACHE, loadPrefs, savePrefs, sortByOrder, toggleIn, type Prefs } from "../prefs";
import { startAutoCheck } from "../updater";
import { ContextMenu, type MenuEntry } from "./ContextMenu";
import { Spinner } from "./Controls";
import { DeviceCard, type StatusEntry } from "./DeviceCard";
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
  const [loading, setLoading] = useState(true);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  // デモモード（ブラウザ）では #settings で設定を開いた状態にできる（UI 確認用）
  const [settingsOpen, setSettingsOpen] = useState(() => !inTauri && location.hash === "#settings");
  const [intervalMin, setIntervalMin] = useState<number>(() => loadLocal("refreshMinutes", 5));
  const [prefs, setPrefs] = useState<Prefs>(loadPrefs);
  const [menu, setMenu] = useState<{ x: number; y: number; id: string } | null>(null);
  const [hintDismissed, setHintDismissed] = useState(() => loadLocal("hintDismissed", false));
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
  const allIds = useMemo(
    () => [...allDevices.map((d) => d.deviceId), ...allRemotes.map((r) => r.deviceId), ...scenes.map((s) => s.sceneId)],
    [allDevices, allRemotes, scenes],
  );
  const deviceById = useMemo(() => new Map(allDevices.map((d) => [d.deviceId, d])), [allDevices]);
  const remoteById = useMemo(() => new Map(allRemotes.map((r) => [r.deviceId, r])), [allRemotes]);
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

  const statusIds = useMemo(() => allDevices.filter(hasStatus).filter((d) => !hidden.has(d.deviceId)).map((d) => d.deviceId), [allDevices, hidden]);
  const wideIds = useMemo(
    () => new Set(allRemotes.filter((r) => remoteKindOf(r.remoteType) === "ac").map((r) => r.deviceId)),
    [allRemotes],
  );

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
    setLoading(true);
    try {
      const [l, sc] = await Promise.all([api.getDevices(), api.getScenes().catch(() => [] as Scene[])]);
      setList(l);
      setScenes(sc);
      const hiddenNow = new Set(loadPrefs().hidden);
      const ids = l.deviceList
        .map(toDeviceItem)
        .filter((d) => hasStatus(d) && !hiddenNow.has(d.deviceId))
        .map((d) => d.deviceId);
      await refreshStatus(ids);
      setLastUpdated(new Date());
    } catch (e) {
      pushToast(errRef.current(e));
    } finally {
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
      if (document.hidden || Date.now() - lastRef.current < ms - 1000) return;
      await refreshStatus(statusIds);
      setLastUpdated(new Date());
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

  const changeView = (v: View) => {
    setView(v);
    saveLocal("view", v);
  };

  const changeInterval = (m: number) => {
    setIntervalMin(m);
    saveLocal("refreshMinutes", m);
  };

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
  }, [loadAll]);

  // ---------- 右クリックメニュー ----------

  const openMenu = useCallback((id: string, e: MouseEvent) => {
    e.preventDefault();
    setMenu({ x: e.clientX, y: e.clientY, id });
  }, []);
  const closeMenu = useCallback(() => setMenu(null), []);

  const menuItems = (id: string): MenuEntry[] => {
    const scene = sceneById.get(id);
    if (scene) return [{ label: t("menu.run"), icon: "play", onSelect: () => runScene(scene) }];
    const device = deviceById.get(id);
    const fav = favorites.has(id);
    const items: MenuEntry[] = [
      {
        label: fav ? t("menu.removeFav") : t("menu.addFav"),
        icon: "star",
        onSelect: () => updatePrefs((p) => ({ ...p, favorites: toggleIn(p.favorites, id) })),
      },
    ];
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

  const q = query.trim().toLowerCase();
  const match = (name: string, type: string) =>
    !q || name.toLowerCase().includes(q) || type.toLowerCase().includes(q);
  const visibleDevices = devices.filter((d) => match(d.deviceName, d.deviceType));
  const visibleRemotes = remotes.filter((r) => match(r.deviceName, r.remoteType));
  const visibleScenes = sortedScenes.filter((s) => match(s.sceneName, ""));

  /** お気に入り（デバイスとリモコンを保存順に混ぜて並べる） */
  const favoriteIds = useMemo(() => {
    const ids = [...visibleDevices, ...visibleRemotes].map((x) => x.deviceId).filter((id) => favorites.has(id));
    return sortByOrder(ids, (id) => id, prefs.order);
  }, [visibleDevices, visibleRemotes, favorites, prefs.order]);

  const counts = useMemo(() => {
    const c: Partial<Record<View, number>> = {
      all: devices.length + remotes.length,
      scene: scenes.length,
      favorite: [...devices, ...remotes].filter((x) => favorites.has(x.deviceId)).length,
    };
    devices.forEach((d) => (c[d.category] = (c[d.category] ?? 0) + 1));
    if (remotes.length) c.remote = remotes.length;
    return c;
  }, [devices, remotes, scenes, favorites]);

  const renderTile = (id: string) => {
    const d = deviceById.get(id);
    if (d) {
      return (
        <DeviceCard
          device={d}
          entry={statuses[id]}
          busy={!!busy[id]}
          favorite={favorites.has(id) && view !== "favorite"}
          onCommand={(cmd, param, patch, type) => runCommand(id, cmd, param, type, patch, true)}
        />
      );
    }
    const r = remoteById.get(id);
    if (r) {
      return (
        <RemoteCard
          remote={r}
          busy={!!busy[id]}
          favorite={favorites.has(id) && view !== "favorite"}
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
      <button className="scene" disabled={busy[id]} onClick={() => runScene(s)}>
        <span className="scene-icon">{busy[id] ? <Spinner /> : <Icon name="sparkles" size={16} />}</span>
        <span className="scene-name">{s.sceneName}</span>
      </button>
    );
  };

  const grid = (ids: string[]) => (
    <SortableGrid ids={ids} renderItem={renderTile} onReorder={reorder} onContextMenu={openMenu} wideIds={wideIds} />
  );
  const sceneGrid = (
    <SortableGrid
      ids={visibleScenes.map((s) => s.sceneId)}
      renderItem={renderScene}
      onReorder={reorder}
      onContextMenu={openMenu}
      className="scene-grid"
    />
  );
  const idsOf = (cat: Category) =>
    cat === "remote"
      ? visibleRemotes.map((r) => r.deviceId)
      : visibleDevices.filter((d) => d.category === cat).map((d) => d.deviceId);

  let content;
  if (!list && loading) {
    content = <SkeletonGrid />;
  } else if (view === "scene") {
    content = visibleScenes.length ? sceneGrid : <Empty icon="sparkles" text={t("home.noScenes")} />;
  } else if (view === "favorite") {
    content = favoriteIds.length ? grid(favoriteIds) : <Empty icon="star" text={t("home.noFavorites")} />;
  } else if (view === "all") {
    const sections = CATEGORY_ORDER.map((cat) => ({ cat, ids: idsOf(cat) })).filter((s) => s.ids.length);
    content = (
      <>
        {!q && <SummaryChips devices={devices} statuses={statuses} onSelect={changeView} />}
        {!hintDismissed && sections.length > 0 && (
          <div className="hint">
            <Icon name="drag" size={16} />
            <span>{t("home.hint")}</span>
            <button
              className="hint-close"
              onClick={() => {
                setHintDismissed(true);
                saveLocal("hintDismissed", true);
              }}
            >
              {t("common.ok")}
            </button>
          </div>
        )}
        {favoriteIds.length > 0 && (
          <section className="section">
            <h3>{t("view.favorite")}</h3>
            {grid(favoriteIds)}
          </section>
        )}
        {visibleScenes.length > 0 && (
          <section className="section">
            <h3>{t("view.scene")}</h3>
            {sceneGrid}
          </section>
        )}
        {sections.map((s) => (
          <section className="section" key={s.cat}>
            <h3>{t(viewKey(s.cat))}</h3>
            {grid(s.ids)}
          </section>
        ))}
        {!sections.length && !visibleScenes.length && <Empty icon="search" text={q ? t("home.noMatch") : t("home.noDevices")} />}
      </>
    );
  } else {
    const ids = idsOf(view);
    content = ids.length ? grid(ids) : <Empty icon={VIEWS.find((v) => v.id === view)?.icon ?? "grid"} text={t("home.emptyCategory")} />;
  }

  const hiddenItems = prefs.hidden
    .map((id) => {
      const d = deviceById.get(id);
      const r = remoteById.get(id);
      return d ? { id, name: d.deviceName } : r ? { id, name: r.deviceName } : null;
    })
    .filter((x): x is { id: string; name: string } => !!x);

  return (
    <div className="app">
      <aside className="sidebar">
        <WindowControls placement="left" />
        <nav className="nav">
          {VIEWS.filter((v) => v.id === "all" || v.id === "favorite" || counts[v.id]).map((v) => (
            <button
              key={v.id}
              className={`nav-item${view === v.id ? " active" : ""}`}
              onClick={() => changeView(v.id)}
            >
              <Icon name={v.icon} size={16} />
              <span className="nav-label">{t(viewKey(v.id))}</span>
              <span className="nav-count">{counts[v.id] ?? 0}</span>
            </button>
          ))}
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
            <input ref={searchRef} placeholder={t("home.search")} value={query} onChange={(e) => setQuery(e.target.value)} />
            {query && (
              <button className="search-clear" onClick={() => setQuery("")} aria-label={t("home.clearSearch")}>
                ×
              </button>
            )}
          </div>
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
        <div className="content">{content}</div>
      </main>

      {menu && <ContextMenu x={menu.x} y={menu.y} items={menuItems(menu.id)} onClose={closeMenu} />}

      <div className="toasts">
        <UpdateBanner />
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.tone}`}>
            {t.text}
          </div>
        ))}
      </div>

      <Settings
        open={settingsOpen}
        interval={intervalMin}
        statusDeviceCount={statusIds.length}
        hiddenItems={hiddenItems}
        onIntervalChange={changeInterval}
        onUnhide={(id) => updatePrefs((p) => ({ ...p, hidden: p.hidden.filter((x) => x !== id) }))}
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

function Empty({ text, icon }: { text: string; icon: Parameters<typeof Icon>[0]["name"] }) {
  return (
    <div className="empty">
      <div className="empty-icon">
        <Icon name={icon} size={26} />
      </div>
      <p>{text}</p>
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
