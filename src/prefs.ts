// お気に入り・非表示・並び順の保存（メインウィンドウとクイックパネルで共有）
import { isRecord, loadLocal, parseDeviceList, saveLocal } from "./api";
import type { Room } from "./rooms";

export const INTERVALS = [0, 1, 5, 15, 30] as const;

export interface DeviceGroup {
  id: string;
  name: string;
  deviceIds: string[];
}

export const GROUP_PREFIX = "grp:";
export const isGroupId = (id: string) => id.startsWith(GROUP_PREFIX);
export const createGroupId = () => `${GROUP_PREFIX}${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

export interface Prefs {
  favorites: string[];
  hidden: string[];
  /** デバイス・リモコン・グループ・シーンの ID を表示順に並べたもの */
  order: string[];
  groups: DeviceGroup[];
  rooms: Room[];
}

function validId(id: unknown): id is string {
  return typeof id === "string" && !!id.trim() && !(id in Object.prototype);
}

export function uniqueIds(value: unknown): string[] {
  return Array.isArray(value) ? [...new Set(value.filter(validId))] : [];
}

function loadCollections(key: "groups"): DeviceGroup[];
function loadCollections(key: "rooms"): Room[];
function loadCollections(key: "groups" | "rooms") {
  const seen = new Set<string>();
  const used = new Set<string>();
  return loadLocal<unknown[]>(key, []).flatMap((raw) => {
    if (!isRecord(raw) || !validId(raw.id) || seen.has(raw.id)
      || typeof raw.name !== "string" || !raw.name.trim()) return [];
    seen.add(raw.id);
    const deviceIds = uniqueIds(raw.deviceIds).filter((id) => !used.has(id));
    const item = { id: raw.id, name: raw.name, deviceIds };
    if (key === "groups") return [item];
    // 古い設定や中断した編集に重複があれば、最初の部屋に所属させる。
    deviceIds.forEach((id) => used.add(id));
    const sources: Room["sources"] = {};
    if (isRecord(raw.sources)) {
      for (const metric of ["temperature", "humidity", "co2", "light"] as const) {
        const source = raw.sources[metric];
        if (validId(source) && deviceIds.includes(source)) sources[metric] = source;
      }
    }
    return [{ ...item, sources }];
  });
}

export function loadPrefs(): Prefs {
  return {
    favorites: uniqueIds(loadLocal("favorites", [])),
    hidden: uniqueIds(loadLocal("hidden", [])),
    order: uniqueIds(loadLocal("order", [])),
    groups: loadCollections("groups"),
    rooms: loadCollections("rooms"),
  };
}

export const PREF_KEYS = ["favorites", "hidden", "order", "groups", "rooms"] as const;

export function savePrefs(p: Prefs, previous?: Prefs) {
  let saved = true;
  for (const key of PREF_KEYS) {
    if (p[key] !== previous?.[key] && !saveLocal(key, p[key])) saved = false;
  }
  return saved;
}

/** 保存された順に並べる。未登録のものは元の順で末尾に置く */
export function sortByOrder<T>(items: T[], getId: (t: T) => string, order: string[]): T[] {
  const idx = new Map(order.map((id, i) => [id, i]));
  return items
    .map((t, i) => ({ t, i, o: idx.get(getId(t)) ?? Number.MAX_SAFE_INTEGER }))
    .sort((a, b) => a.o - b.o || a.i - b.i)
    .map((x) => x.t);
}

/**
 * 一部のグリッドを並べ替えた結果を全体の順序に反映する。
 * グリッド内の ID が占めていた位置に、新しい順で入れ直す。
 */
export function applyReorder(order: string[], allIds: string[], next: string[]): string[] {
  const full = [...new Set([...order, ...allIds])];
  const known = new Set(full);
  const moved = new Set(next.filter((id) => known.has(id)));
  const sequence = [...moved];
  let i = 0;
  return full.map((id) => (moved.has(id) ? sequence[i++] : id));
}

/** ドラッグとメニューの並べ替えで同じ挿入位置を使う。 */
export function moveItem<T>(items: T[], from: number, to: number) {
  if (from === to || from < 0 || to < 0 || from >= items.length || to >= items.length) return items;
  const next = items.slice();
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}

export const toggleIn = <T extends string>(list: T[], id: T) =>
  list.includes(id) ? list.filter((x) => x !== id) : [...list, id];

// ---------- メインウィンドウとクイックパネルで共有するキャッシュ ----------

export const CACHE = {
  list: "cache:list",
  scenes: "cache:scenes",
  statuses: "cache:statuses",
  lastScene: "cache:lastScene",
} as const;

type CatalogKey = typeof CACHE.list | typeof CACHE.scenes;

/** メイン画面を開かない使い方でも、削除・変更した機器やシーンが残り続けないようにする。 */
export function cacheCatalog(key: CatalogKey, value: unknown, now = Date.now()) {
  return saveLocal(key, { at: now, value });
}

function catalogEntry(key: CatalogKey, now: number) {
  const saved = loadLocal<unknown>(key, null);
  if (!isRecord(saved) || typeof saved.at !== "number" || !Number.isSafeInteger(saved.at)
    || saved.at <= 0 || saved.at > now) return null;
  return { age: now - saved.at, value: saved.value };
}

export function readCatalog(key: CatalogKey, now = Date.now()) {
  const saved = catalogEntry(key, now);
  return saved && saved.age < 60 * 60_000 ? saved.value : null;
}

/** 期限切れの一覧を使えるのは端末内の履歴の参照だけ。操作・同期・記録対象には渡さない。 */
export function historyCatalog(now = Date.now()) {
  return parseDeviceList(catalogEntry(CACHE.list, now)?.value)?.deviceList ?? [];
}

export function clearDeviceCache() {
  for (const key of Object.values(CACHE)) {
    try {
      localStorage.removeItem(key);
    } catch {
      // 保存領域が使えない場合も、連携解除は続ける。
    }
  }
}
