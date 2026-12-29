import type { ReactNode } from "react";
import { KIND_ICON, type DeviceItem, type RemoteItem, type StatusEntry } from "../devices";
import { METRICS, type Metric } from "../history";
import { useI18n } from "../i18n";
import { roomReading, roomSensors, type Room } from "../rooms";
import { Icon, type IconName } from "./Icon";
import { SortableGrid } from "./SortableGrid";
import { RoomTrend } from "./RoomTrend";

const icons: Record<Metric["id"], IconName> = {
  temperature: "thermo",
  humidity: "drop",
  co2: "air",
  light: "sun",
};

export interface RoomSelection {
  id: string;
  attentionOnly: boolean;
}

interface MonitorProps {
  devices: DeviceItem[];
  remotes: RemoteItem[];
  statuses: Record<string, StatusEntry>;
  attention: Set<string>;
  onSelect: (selection: RoomSelection) => void;
  onHistory: (id: string, metric: Metric["id"]) => void;
  onEdit: (room: Room) => void;
}

/** ホーム・部屋一覧・個別の部屋で同じ測定元と値を使う。 */
function RoomRow({ room, detail, devices, remotes, statuses, attention, onSelect, onHistory, onEdit }: MonitorProps & {
  room: Room;
  detail?: RoomSelection;
}) {
  const { t } = useI18n();
  const members = roomSensors(room.deviceIds, devices);
  const count = [...devices, ...remotes].filter((d) => room.deviceIds.includes(d.deviceId)).length;
  const warnings = members.filter((d) => attention.has(d.deviceId)).length;
  const pending = members.some(({ deviceId }) => !statuses[deviceId]?.data && statuses[deviceId]?.error == null);
  const checked = members.length > 0 && !pending;
  const editLabel = `${t("room.edit")} · ${room.name}`;
  const memberCount = t("grp.memberCount", { n: count });

  return (
    <article className={`room-row${detail ? " room-detail" : ""}`} aria-label={room.name}>
      <div className="room-name">
        {!detail && <span className="room-grip" title={t("room.order")}><Icon name="drag" size={18} /></span>}
        <button title={room.name} aria-label={`${room.name} · ${memberCount}`}
          onClick={() => onSelect({ id: room.id, attentionOnly: false })}>
          <strong>{room.name}</strong>
          <small>{memberCount}</small>
        </button>
      </div>
      {METRICS.map((metric) => {
        const { source, text, failed, historyId } = roomReading(metric, room, members, statuses, t);
        const at = historyId && statuses[historyId]?.at;
        const label = t(metric.label);
        const title = [label, source?.deviceName, historyId && t("hist.open")].filter(Boolean).join(" · ");
        return (
          <button
            key={metric.id}
            className={`room-reading reading-${metric.id}${failed ? " failed" : ""}`}
            title={title}
            aria-label={`${label} ${text}${source ? ` · ${source.deviceName}` : ""}${historyId ? ` · ${t("hist.open")}` : ""}`}
            disabled={!historyId}
            onClick={() => historyId && onHistory(historyId, metric.id)}
          >
            <span className="room-reading-value">
              <small><Icon name={icons[metric.id]} size={14} />{label}</small>
              <strong>{text}</strong>
            </span>
            {source && at && !failed && text !== "—" && (
              <RoomTrend key={source.deviceId} device={source} metric={metric} />
            )}
            {detail && <small className="room-source">{source?.deviceName ?? "—"}</small>}
          </button>
        );
      })}
      <div className="room-actions">
        <button
          className={`room-attention${checked && !warnings ? " clear" : ""}`}
          aria-pressed={!!detail?.attentionOnly}
          disabled={!warnings && !detail?.attentionOnly}
          onClick={() => onSelect({ id: room.id, attentionOnly: !detail?.attentionOnly })}
        >
          {(warnings > 0 || checked) && <Icon name={warnings ? "alert" : "check"} size={14} />}
          {checked && !warnings ? t("chip.noAlerts") : `${t("view.attention")} ${warnings || (pending ? "…" : "—")}`}
        </button>
        {!detail && (
          <button className="room-edit" title={editLabel} aria-label={editLabel} onClick={() => onEdit(room)}>
            <Icon name="edit" size={15} />
          </button>
        )}
      </div>
    </article>
  );
}

interface OverviewProps extends MonitorProps {
  rooms: Room[];
  onReorder: (ids: string[]) => void;
}

export function RoomOverview({ rooms, onReorder, ...monitor }: OverviewProps) {
  const byId = new Map(rooms.map((r) => [r.id, r]));
  return (
    <SortableGrid
      className="room-rows"
      ids={rooms.map((room) => room.id)}
      renderItem={(id) => <RoomRow room={byId.get(id)!} {...monitor} />}
      onReorder={onReorder}
    />
  );
}

interface RoomsProps extends OverviewProps {
  selection: RoomSelection | null;
  searching: boolean;
  matches: (name: string) => boolean;
  deviceIds: string[];
  unassigned: (DeviceItem | RemoteItem)[];
  onBack: () => void;
  onCreate: () => void;
  onAssign: (deviceId: string) => void;
  grid: (ids: string[]) => ReactNode;
  noMatch: ReactNode;
}

export function Rooms({
  selection, rooms, searching, matches, deviceIds, unassigned, onBack, onCreate, onAssign, onReorder, grid, noMatch, ...monitor
}: RoomsProps) {
  const { t } = useI18n();
  const room = rooms.find((r) => r.id === selection?.id);
  if (room && selection) {
    const ids = deviceIds.filter((id) => room.deviceIds.includes(id) && (!selection.attentionOnly || monitor.attention.has(id)));
    return (
      <section className="section">
        <div className="section-head room-heading">
          <button className="pill" onClick={onBack}><Icon name="down" className="room-back" size={14} />{t("room.overview")}</button>
          <span className="room-trend-label"><Icon name="chart" size={14} />{t("room.trend")}</span>
          <button className="pill" onClick={() => monitor.onEdit(room)}><Icon name="edit" size={14} />{t("room.edit")}</button>
        </div>
        <RoomRow room={room} detail={selection} {...monitor} />
        <div className="section-head">
          <h3>{t(selection.attentionOnly ? "view.attention" : "room.members")}</h3>
          {selection.attentionOnly && (
            <button className="pill" onClick={() => monitor.onSelect({ id: room.id, attentionOnly: false })}>
              {t("room.showAll")}
            </button>
          )}
        </div>
        {ids.length ? grid(ids) : searching ? noMatch : (
          <div className="empty room-empty">
            <p>{t(selection.attentionOnly ? "home.noAttention" : "room.empty")}</p>
            {!selection.attentionOnly && <button className="pill" onClick={() => monitor.onEdit(room)}>{t("room.edit")}</button>}
          </div>
        )}
      </section>
    );
  }

  const visible = rooms.filter((r) => matches(r.name) || r.deviceIds.some((id) => deviceIds.includes(id)));
  const pending = unassigned.filter((d) => matches(t("room.unassigned")) || deviceIds.includes(d.deviceId));
  if (searching && !visible.length && !pending.length) return <>{noMatch}</>;
  return (
    <>
      <section className="section">
        <div className="section-head room-heading">
          <h3>{t("room.overview")}</h3>
          <span className="room-trend-label"><Icon name="chart" size={14} />{t("room.trend")}</span>
          <button className="primary-btn compact" onClick={onCreate}><Icon name="plus" size={14} />{t("room.create")}</button>
        </div>
        {!!visible.length && <RoomOverview rooms={visible} onReorder={onReorder} {...monitor} />}
        {!rooms.length && (
          <div className="room-welcome">
            <Icon name="rooms" size={28} />
            <p>{t("room.welcome")}</p>
          </div>
        )}
      </section>
      {!!pending.length && (
        <section className="section">
          <div className="section-head"><h3>{t("room.unassigned")} <span className="muted">{pending.length}</span></h3></div>
          <div className="room-pending">
            {pending.map((d) => (
              <button key={d.deviceId} className={`cat-${d.category}`} onClick={() => onAssign(d.deviceId)}
                aria-label={`${t("room.assign")} · ${d.deviceName}`}>
                <span className="group-item-icon"><Icon name={"kind" in d ? KIND_ICON[d.kind] : "remote"} size={15} /></span>
                <span className="group-item-name" title={d.deviceName}>{d.deviceName}</span>
                <Icon name="plus" size={15} />
              </button>
            ))}
          </div>
        </section>
      )}
    </>
  );
}
