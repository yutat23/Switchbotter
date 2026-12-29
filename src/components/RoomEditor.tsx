import { useState, type ReactNode } from "react";
import { KIND_ICON, viewKey, type DeviceItem, type RemoteItem, type StatusEntry } from "../devices";
import { METRICS } from "../history";
import { makeMatcher, nameKey } from "../home";
import { useI18n } from "../i18n";
import { toggleIn } from "../prefs";
import { roomLookup, roomSensors, sourcesFor, UNASSIGNED, type Room } from "../rooms";
import { Icon } from "./Icon";
import { Sheet } from "./Sheet";

type Member = DeviceItem | RemoteItem;

function RoomDialog({ title, children, onClose, wide }: {
  title: string; children: ReactNode; onClose: () => void; wide?: boolean;
}) {
  return (
    <Sheet className={`room-dialog${wide ? " with-sources" : ""}`} label={title} onClose={onClose}>
      <div className="room-dialog-inner">
        <h2>{title}</h2>
        {children}
      </div>
    </Sheet>
  );
}

interface EditorProps {
  rooms: Room[];
  room?: Room;
  initialDeviceId?: string;
  devices: DeviceItem[];
  remotes: RemoteItem[];
  statuses: Record<string, StatusEntry>;
  onSave: (room: Room, index: number) => void;
  onDelete: (room: Room) => void;
  onClose: () => void;
}

/** 部屋を編集する間は所属も測定元も下書きに留め、保存時にまとめて反映する。 */
export function RoomEditor({ rooms, room, initialDeviceId, devices, remotes, statuses, onSave, onDelete, onClose }: EditorProps) {
  const { t } = useI18n();
  const [name, setName] = useState(room?.name ?? "");
  const [index, setIndex] = useState(room ? rooms.findIndex((r) => r.id === room.id) : rooms.length);
  const [ids, setIds] = useState(room?.deviceIds ?? (initialDeviceId ? [initialDeviceId] : []));
  const [sources, setSources] = useState<Room["sources"]>(room?.sources ?? {});
  const [deleting, setDeleting] = useState(false);
  const [search, setSearch] = useState("");

  if (deleting && room) {
    return (
      <RoomDialog key="confirm" title={t("room.delete")} onClose={() => setDeleting(false)}>
        <p className="room-confirm">{t("room.confirmDelete", { name: room.name })}</p>
        <div className="btn-row">
          <button className="pill" onClick={() => setDeleting(false)}>{t("grp.cancel")}</button>
          <button className="pill danger" onClick={() => onDelete(room)}>{t("room.delete")}</button>
        </div>
      </RoomDialog>
    );
  }

  const lookup = roomLookup(rooms);
  const members: Member[] = [...devices, ...remotes];
  const match = makeMatcher(search);
  const duplicate = rooms.some((r) => r.id !== room?.id && nameKey(r.name) === nameKey(name));
  const valid = !!name.trim() && !duplicate;
  const filtered = members.filter((d) => match(
    d.deviceName, "deviceType" in d ? d.deviceType : d.remoteType, lookup.get(d.deviceId)?.name ?? t("room.unassigned"),
    "deviceType" in d ? t(viewKey(d.category)) : t("view.remote"),
  ));
  const selected = members.filter((d) => ids.includes(d.deviceId));
  const moving = selected.filter((d) => lookup.has(d.deviceId) && lookup.get(d.deviceId)?.id !== room?.id);
  const sensors = roomSensors(ids, devices);
  const metrics = METRICS.map((m) => ({ ...m, choices: sourcesFor(m.id, sensors, statuses) }))
    .filter((m) => m.choices.length);
  const positions = rooms.length + (room ? 0 : 1);

  return (
    <RoomDialog title={t(room ? "room.edit" : "room.create")} onClose={onClose} wide={metrics.length > 0}>
      <form className="room-form" onSubmit={(e) => {
        e.preventDefault();
        if (!valid) return;
        onSave({
          id: room?.id ?? `room:${Date.now().toString(36)}`,
          name: name.trim(),
          deviceIds: ids,
          sources,
        }, index);
      }}>
        <div className="room-form-body">
          <div className="room-form-name">
            <label className="field">
              <span>{t("room.name")}</span>
              <input
                className="text-input"
                value={name}
                data-initial-focus
                maxLength={64}
                required
                aria-invalid={duplicate}
                placeholder={t("room.example")}
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            {positions > 1 && (
              <label className="field">
                <span>{t("room.order")}</span>
                <select className="text-input" value={index} onChange={(e) => setIndex(Number(e.target.value))}>
                  {Array.from({ length: positions }, (_, i) => <option key={i} value={i}>{i + 1}</option>)}
                </select>
              </label>
            )}
          </div>
          {duplicate && <div className="err-text" role="alert">{t("room.duplicate")}</div>}
          <div className="field group-picker-field">
            <div className="group-picker-head">
              <strong>{t("room.members")}</strong>
              <span className="muted">{t("grp.selectedCount", { n: selected.length })}</span>
            </div>
            {members.length > 6 && (
              <input type="search" className="text-input" aria-label={t("home.search")} placeholder={t("home.search")}
                value={search} onChange={(e) => setSearch(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter") e.preventDefault(); }}
              />
            )}
            <div className="group-picker-list">
              {!filtered.length && <div className="group-picker-empty">{t(search ? "home.noMatch" : "home.noDevices")}</div>}
              {filtered.map((d) => {
                const checked = ids.includes(d.deviceId);
                const current = lookup.get(d.deviceId);
                const type = "deviceType" in d ? d.deviceType : d.remoteType;
                return (
                  <button key={d.deviceId} type="button" className={`group-picker-item${checked ? " checked" : ""}`}
                    aria-pressed={checked} onClick={() => setIds((prev) => toggleIn(prev, d.deviceId))}>
                    <span className={`group-check${checked ? " on" : ""}`}>{checked && <Icon name="check" size={11} />}</span>
                    <span className={`group-item-icon cat-${d.category}`}>
                      <Icon name={"kind" in d ? KIND_ICON[d.kind] : "remote"} size={14} />
                    </span>
                    <span className="group-item-name" title={d.deviceName}>{d.deviceName}</span>
                    <span className="muted" title={type}>{type}</span>
                    <span className="badge" title={current?.name}>{current?.name ?? t("room.unassigned")}</span>
                  </button>
                );
              })}
            </div>
            {moving.length > 0 && <span className="room-moving">{t("room.moving", { n: moving.length })}</span>}
          </div>
          {metrics.length > 0 && (
            <div className="field">
              <strong>{t("room.sources")}</strong>
              <div className="room-sources">
                {metrics.map(({ id, label, choices }) => (
                  <label className="field" key={id}>
                    <span>{t(label)}</span>
                    <select className="text-input" value={choices.some((d) => d.deviceId === sources[id]) ? sources[id] : ""}
                      onChange={(e) => setSources({ ...sources, [id]: e.target.value })}>
                      <option value="">{t("room.auto", { name: choices[0].deviceName })}</option>
                      {choices.map((d) => <option key={d.deviceId} value={d.deviceId}>{d.deviceName} · {d.deviceType}</option>)}
                    </select>
                  </label>
                ))}
              </div>
            </div>
          )}
        </div>
        <div className="sheet-footer">
          {room && (
            <button type="button" className="pill" onClick={() => setDeleting(true)}>
              <Icon name="trash" size={14} />{t("room.delete")}
            </button>
          )}
          <div className="btn-row">
            <button type="button" className="pill" onClick={onClose}>{t("grp.cancel")}</button>
            <button type="submit" className="primary-btn compact" disabled={!valid}>{t("grp.save")}</button>
          </div>
        </div>
      </form>
    </RoomDialog>
  );
}

/** タイルのメニューや「未設定」から1台だけ移動する。 */
export function AssignRoom({ device, rooms, onMove, onCreate, onClose }: {
  device: Member;
  rooms: Room[];
  onMove: (id: string) => void;
  onCreate: () => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const current = rooms.find((r) => r.deviceIds.includes(device.deviceId))?.id ?? UNASSIGNED;
  return (
    <RoomDialog title={t("room.assign")} onClose={onClose}>
      <strong className="room-assign-name">{device.deviceName}</strong>
      <div className="group-picker-list room-assign-list">
        {[...rooms, { id: UNASSIGNED, name: t("room.unassigned") }].map((r) => (
          <button key={r.id} className={`group-picker-item${current === r.id ? " checked" : ""}`}
            aria-pressed={current === r.id} onClick={() => onMove(r.id)}>
            <Icon name="rooms" size={16} />
            <span className="group-item-name" title={r.name}>{r.name}</span>
            {current === r.id && <Icon name="check" size={16} />}
          </button>
        ))}
      </div>
      <div className="sheet-footer">
        <button className="pill" onClick={onCreate}><Icon name="plus" size={14} />{t("room.create")}</button>
        <button className="pill" onClick={onClose}>{t("grp.cancel")}</button>
      </div>
    </RoomDialog>
  );
}
