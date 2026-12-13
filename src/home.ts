import { hasStatus, isLowBattery, summarize, type DeviceItem, type StatusEntry, type View } from "./devices";
import type { TFn } from "./i18n";
import type { Prefs } from "./prefs";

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
  for (const d of devices) {
    if (!hasStatus(d)) continue;
    const id = d.deviceId;
    const entry = statuses[id];
    if (entry?.error != null) {
      attention.add(id);
      continue;
    }
    if (!entry?.data) continue;
    const state = summarize(d, entry.data, t);
    if (state.on && state.toggleable) powered.add(id);
    if (state.warn || isLowBattery(entry.data)) attention.add(id);
  }
  return { powered, attention };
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
