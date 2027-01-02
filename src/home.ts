import { hasStatus, isDualRelay, isLowBattery, summarize, type DeviceItem, type StatusEntry, type View } from "./devices";
import type { TFn } from "./i18n";
import type { Prefs } from "./prefs";

/** 名前の重複判定では大文字や全角・半角の違いを無視する。 */
export const nameKey = (s: string) => s.trim().normalize("NFKC").toLowerCase();

function searchKey(s: string) {
  return nameKey(s).replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));
}

/** 空白区切りの全キーワードを部屋・機器名・機種などのどこかに含むか。 */
export function makeMatcher(query: string) {
  const terms = searchKey(query).split(/\s+/).filter(Boolean);
  return (...fields: string[]) => {
    if (!terms.length) return true;
    const haystack = searchKey(fields.join("\n"));
    return terms.every((term) => haystack.includes(term));
  };
}

/** 取得対象・リクエスト数は変えず、ホームの上部にある機器から読み込む。 */
export function statusQueue(devices: DeviceItem[], prefs: Prefs): string[] {
  const hidden = new Set(prefs.hidden);
  const priority = new Set(prefs.favorites);
  for (const group of prefs.groups) {
    if (priority.has(group.id)) group.deviceIds.forEach((id) => priority.add(id));
  }
  return devices
    .filter((d) => hasStatus(d) && !hidden.has(d.deviceId))
    .map((d) => d.deviceId)
    .sort((a, b) => Number(priority.has(b)) - Number(priority.has(a)));
}

/** 「オン」は電源を操作できる実機に限定。温湿度計の点灯表示や赤外線の送信履歴を含めない。 */
export function quickViews(devices: DeviceItem[], statuses: Record<string, StatusEntry>, t: TFn) {
  const powered = new Set<string>();
  const attention = new Set<string>();
  const warning = new Set<string>();
  const battery = new Set<string>();
  const failed = new Set<string>();
  for (const d of devices) {
    if (!hasStatus(d)) continue;
    const id = d.deviceId;
    const entry = statuses[id];
    if (entry?.error != null) {
      // 取得失敗の機器を、古い値で「電源オン」や「電池切れ」に分類しない。
      failed.add(id);
    } else if (entry) {
      if (entry.confirming || entry.lockMismatch) warning.add(id);
      if (entry.data) {
        const state = summarize(d, entry.data, t);
        if (state.on && (state.toggleable || isDualRelay(d))) powered.add(id);
        if (state.warn) warning.add(id);
        if (isLowBattery(entry.data)) battery.add(id);
      }
    }
    if (failed.has(id) || warning.has(id) || battery.has(id)) attention.add(id);
  }
  return { powered, attention, warning, battery, failed };
}

export interface Section {
  view: View;
  ids: string[];
}

/** お気に入りを上に集め、カテゴリには残りの機器だけを表示する。 */
export function homeSections(sceneIds: string[], favoriteIds: string[], sections: Section[]): Section[] {
  const pinned = new Set(favoriteIds);
  const ordered: Section[] = [
    { view: "scene", ids: sceneIds },
    { view: "favorite", ids: favoriteIds },
    ...sections.map(({ view, ids }) => ({ view, ids: ids.filter((id) => !pinned.has(id)) })),
  ];
  return ordered.filter(({ ids }) => ids.length > 0);
}

// シーン名はユーザー設定のまま、背景だけを切り替える。
export function sceneArt(name: string) {
  if (/おはよう|起床|朝|morning|wake|morgen|réveil|matin|早安|아침/i.test(name)) return "morning";
  if (/おやすみ|就寝|夜|night|sleep|nacht|nuit|晚安|睡眠|취침/i.test(name)) return "night";
  if (/外出|いってきます|away|leaving|unterwegs|départ|出门|出門|외출/i.test(name)) return "away";
  return "day";
}
