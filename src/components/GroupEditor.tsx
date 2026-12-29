import { useState } from "react";
import { isGroupableDevice, KIND_ICON, viewKey, type Category, type DeviceItem } from "../devices";
import { makeMatcher, nameKey } from "../home";
import type { StatusMap } from "../status";
import { useI18n } from "../i18n";
import { createGroupId, type DeviceGroup } from "../prefs";
import { Icon } from "./Icon";
import { Sheet } from "./Sheet";

interface Props {
  group?: DeviceGroup;
  deleting?: boolean;
  groups: DeviceGroup[];
  devices: DeviceItem[];
  statuses: StatusMap;
  roomName: (id: string) => string;
  onSave: (group: DeviceGroup) => void;
  onDelete: (id: string) => void;
  onClose: () => void;
}

const PICKER_CATEGORIES: Category[] = ["light", "switch", "curtain", "appliance"];

/** グループの作成・編集シート */
export function GroupEditor({ group, deleting, groups, devices, statuses, roomName, onSave, onDelete, onClose }: Props) {
  const { t } = useI18n();
  const [name, setName] = useState(group?.name ?? "");
  const [selected, setSelected] = useState(group?.deviceIds ?? []);
  const [confirmDelete, setConfirmDelete] = useState(!!deleting);
  const [search, setSearch] = useState("");

  if (confirmDelete && group) {
    const cancel = deleting ? onClose : () => setConfirmDelete(false);
    return (
      <Sheet key="confirm" label={t("grp.delete")} onClose={cancel}>
        <h2>{t("grp.delete")}</h2>
        <p className="room-confirm">{t("grp.confirmDelete", { name: group.name })}</p>
        <div className="btn-row">
          <button className="pill" onClick={cancel}>{t("grp.cancel")}</button>
          <button className="pill danger" onClick={() => { onDelete(group.id); onClose(); }}>{t("grp.delete")}</button>
        </div>
      </Sheet>
    );
  }

  const candidates = devices.filter((d) => isGroupableDevice(d)
    && (d.kind !== "bot" || statuses[d.deviceId]?.data?.deviceMode === "switchMode"));
  const valid = new Set(candidates.map((d) => d.deviceId));
  const excluded = selected.filter((id) => !valid.has(id));
  const duplicate = groups.some((g) => g.id !== group?.id && nameKey(g.name) === nameKey(name));
  const match = makeMatcher(search);
  const items = candidates.filter((d) => match(d.deviceName, d.deviceType, t(viewKey(d.category)), roomName(d.deviceId)));
  const sections = PICKER_CATEGORIES.map((cat) => ({ cat, items: items.filter((d) => d.category === cat) }))
    .filter((s) => s.items.length > 0);
  const selectedSet = new Set(selected);
  const toggle = (id: string) =>
    setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));

  const canSave = name.trim().length > 0 && !duplicate && selected.length > 0;
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSave) return;
    onSave({
      id: group?.id ?? createGroupId(),
      name: name.trim(),
      deviceIds: selected,
    });
    onClose();
  };

  return (
    <Sheet className="group-dialog" label={t(group ? "grp.editTitle" : "grp.newTitle")} onClose={onClose}>
      <form className="group-editor" onSubmit={submit}>
        <h2>{t(group ? "grp.editTitle" : "grp.newTitle")}</h2>

        <label className="field">
          <span>{t("grp.name")}</span>
          <input
            className="text-input"
            data-initial-focus
            maxLength={64}
            required
            aria-invalid={duplicate}
            placeholder={t("grp.namePlaceholder")}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        {duplicate && <div className="err-text" role="alert">{t("grp.duplicate")}</div>}

        <div className="field group-picker-field">
          <div className="group-picker-head">
            <span>{t("grp.devices")}</span>
            <span className="muted">{t("grp.selectedCount", { n: selected.length })}</span>
          </div>
          {(candidates.length > 6 || search) && (
            <input className="text-input" type="search" aria-label={t("home.search")} placeholder={t("home.search")}
              value={search} onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") e.preventDefault(); }}
            />
          )}
          {sections.length === 0 ? (
            <div className="group-picker-empty">{t(search ? "home.noMatch" : "grp.noEligible")}</div>
          ) : (
            <div className="group-picker-list">
              {sections.map((sec) => (
                <div key={sec.cat} className="group-picker-sec">
                  <div className="group-picker-cat">{t(viewKey(sec.cat))}</div>
                  {sec.items.map((d) => {
                    const checked = selectedSet.has(d.deviceId);
                    return (
                      <button
                        key={d.deviceId}
                        type="button"
                        aria-pressed={checked}
                        className={`group-picker-item${checked ? " checked" : ""}`}
                        onClick={() => toggle(d.deviceId)}
                      >
                        <span className={`group-check${checked ? " on" : ""}`}>
                          {checked && <Icon name="check" size={11} />}
                        </span>
                        <span className={`group-item-icon cat-${d.category}`}>
                          <Icon name={KIND_ICON[d.kind]} size={14} />
                        </span>
                        <span className="group-item-name">{d.deviceName}</span>
                        <span className="badge">{d.deviceType}</span>
                      </button>
                    );
                  })}
                </div>
              ))}
            </div>
          )}
        </div>

        {excluded.length ? (
          <div className="group-excluded">
            <span>{t("grp.excluded", { n: excluded.length })}</span>
            <button type="button" className="pill" onClick={() => setSelected(selected.filter((id) => valid.has(id)))}>
              {t("grp.removeExcluded")}
            </button>
          </div>
        ) : <p className="group-editor-note">{t("grp.note")}</p>}

        <div className="sheet-footer">
          <div>
            {group && (
              <button type="button" className="pill danger" onClick={() => setConfirmDelete(true)}>
                <Icon name="trash" size={14} />
                {t("grp.delete")}
              </button>
            )}
          </div>
          <div className="btn-row">
            <button type="button" className="pill" onClick={onClose}>
              {t("grp.cancel")}
            </button>
            <button type="submit" className="primary-btn compact" disabled={!canSave}>
              {t("grp.save")}
            </button>
          </div>
        </div>
      </form>
    </Sheet>
  );
}
