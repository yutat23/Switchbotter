// お気に入り・非表示・並び順の保存（メインウィンドウとクイックパネルで共有）
import { loadLocal, saveLocal } from "./api";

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
}

export function loadPrefs(): Prefs {
  return {
    favorites: loadLocal<string[]>("favorites", []),
    hidden: loadLocal<string[]>("hidden", []),
    order: loadLocal<string[]>("order", []),
    groups: loadLocal<DeviceGroup[]>("groups", []),
  };
}

export function savePrefs(p: Prefs) {
  saveLocal("favorites", p.favorites);
  saveLocal("hidden", p.hidden);
  saveLocal("order", p.order);
  saveLocal("groups", p.groups);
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
  const known = new Set(order);
  const full = [...order, ...allIds.filter((id) => !known.has(id))];
  const moved = new Set(next);
  let i = 0;
  return full.map((id) => (moved.has(id) ? next[i++] : id));
}

export const toggleIn = <T extends string>(list: T[], id: T) =>
  list.includes(id) ? list.filter((x) => x !== id) : [...list, id];

// ---------- メインウィンドウが書き、クイックパネルが読むキャッシュ ----------

export const CACHE = {
  list: "cache:list",
  scenes: "cache:scenes",
  statuses: "cache:statuses",
} as const;

export interface StatusCache {
  at: number;
  data: Record<string, Record<string, unknown>>;
}
