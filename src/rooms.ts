import { ambientLight, fmtNum, hasStatus, lightLevelMax, type DeviceItem, type StatusEntry } from "./devices";
import { isHistoryDevice, type Metric } from "./history";
import type { TFn } from "./i18n";

export interface Room {
  id: string;
  name: string;
  /** 物理デバイスと赤外線リモコン。1台につき1部屋 */
  deviceIds: string[];
  /** 未指定の項目は、部屋に追加した順に対応機器を選ぶ */
  sources: Partial<Record<Metric["id"], string>>;
}

export const UNASSIGNED = "unassigned";

export function roomLookup(rooms: Room[]) {
  const map = new Map<string, Room>();
  for (const room of rooms) {
    for (const id of room.deviceIds) map.set(id, room);
  }
  return map;
}

/** 移動と測定元の解除を一緒に行い、元の部屋に参照を残さない。 */
function withMembers(room: Room, deviceIds: string[]): Room {
  const sources = Object.fromEntries(Object.entries(room.sources).filter(([, id]) => deviceIds.includes(id)));
  return { ...room, deviceIds, sources };
}

export function saveRoom(rooms: Room[], draft: Room, position?: number): Room[] {
  const moved = new Set(draft.deviceIds);
  const saved = withMembers(draft, [...moved]);
  const previous = rooms.findIndex((room) => room.id === draft.id);
  const next = rooms.filter((room) => room.id !== draft.id).map((room) => {
    if (!room.deviceIds.some((id) => moved.has(id))) return room;
    return withMembers(room, room.deviceIds.filter((id) => !moved.has(id)));
  });
  next.splice(position ?? (previous < 0 ? next.length : previous), 0, saved);
  return next;
}

export function moveDevice(rooms: Room[], deviceId: string, to: string): Room[] {
  const target = rooms.find((room) => room.id === to);
  if (target) return saveRoom(rooms, { ...target, deviceIds: [...target.deviceIds, deviceId] });
  if (to !== UNASSIGNED) return rooms;
  return rooms.map((room) => room.deviceIds.includes(deviceId)
    ? withMembers(room, room.deviceIds.filter((id) => id !== deviceId))
    : room);
}

/** 呼び出し元の一覧から非表示機器とリモコンを除き、追加順を維持する。 */
export function roomSensors(ids: string[], visible: DeviceItem[]): DeviceItem[] {
  const byId = new Map(visible.filter(hasStatus).map((d) => [d.deviceId, d]));
  return ids.map((id) => byId.get(id)).filter((d): d is DeviceItem => !!d);
}

/** 初回取得中や取得失敗時にも、機種から判別できる測定元を選択できるようにする。 */
export function sourcesFor(metric: Metric["id"], members: DeviceItem[], statuses: Record<string, StatusEntry>): DeviceItem[] {
  if (metric === "light") {
    const hubs = members.filter((d) => lightLevelMax(d.deviceType));
    const sensors = members.filter((d) => d.kind === "sensor" && (
      /motion|contact/i.test(d.deviceType) || ["bright", "dim"].includes(statuses[d.deviceId]?.data?.brightness)
    ));
    return [...hubs, ...sensors];
  }
  return members.filter((d) => {
    if (!isHistoryDevice(d) || d.kind === "sensor") return false;
    const s = statuses[d.deviceId]?.data;
    if (metric === "co2") return /co2/i.test(d.deviceType) || Number.isFinite(s?.CO2);
    if (metric === "humidity") return d.kind === "meter" || Number.isFinite(s?.humidity);
    return true;
  });
}

export function roomReading(
  metric: Metric,
  room: Room,
  members: DeviceItem[],
  statuses: Record<string, StatusEntry>,
  t: TFn,
) {
  const candidates = sourcesFor(metric.id, members, statuses);
  const source = candidates.find((d) => d.deviceId === room.sources[metric.id]) ?? candidates[0];
  if (!source) return { text: "—" };
  const entry = statuses[source.deviceId];
  const historyId = isHistoryDevice(source) ? source.deviceId : undefined;
  if (entry?.error != null) return { source, historyId, text: t("home.unavailable"), failed: true };
  const s = entry?.data;
  if (!s) return { source, historyId, text: "…" };
  if (metric.id === "light") {
    if (!lightLevelMax(source.deviceType)) {
      const text = s.brightness === "bright" ? t("st.bright") : s.brightness === "dim" ? t("st.dim") : "—";
      return { source, text };
    }
    return { source, historyId, text: ambientLight(source, s) ?? "—" };
  }
  const value = s[metric.id === "co2" ? "CO2" : metric.id];
  const text = Number.isFinite(value) ? `${fmtNum(value, metric.digits)}${metric.unit}` : "—";
  return { source, historyId, text };
}
