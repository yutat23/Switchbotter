import { useEffect, useMemo, useState } from "react";
import { isGroupableDevice, KIND_ICON, viewKey, type Category, type DeviceItem } from "../devices";
import { useI18n } from "../i18n";
import { createGroupId, type DeviceGroup } from "../prefs";
import { Icon } from "./Icon";

interface Props {
  open: boolean;
  /** null のときは新規作成、指定時は編集 */
  group: DeviceGroup | null;
  devices: DeviceItem[];
  onSave: (group: DeviceGroup) => void;
  onDelete?: (id: string) => void;
  onClose: () => void;
}

const PICKER_CATEGORIES: Category[] = ["light", "switch", "curtain", "appliance"];

/** グループの作成・編集シート */
export function GroupEditor({ open, group, devices, onSave, onDelete, onClose }: Props) {
  const { t } = useI18n();
  const [name, setName] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const candidates = useMemo(() => devices.filter(isGroupableDevice), [devices]);
  const sections = useMemo(
    () =>
      PICKER_CATEGORIES.map((cat) => ({
        cat,
        items: candidates.filter((d) => d.category === cat),
      })).filter((s) => s.items.length > 0),
    [candidates],
  );

  useEffect(() => {
    if (!open) return;
    setName(group?.name ?? "");
    const valid = new Set(candidates.map((d) => d.deviceId));
    setSelected((group?.deviceIds ?? []).filter((id) => valid.has(id)));
    setConfirmDelete(false);
  }, [open, group, candidates]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  const selectedSet = new Set(selected);
  const toggle = (id: string) =>
    setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));

  const canSave = name.trim().length > 0 && selected.length > 0;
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
    <div className="sheet-backdrop" onClick={onClose}>
      <form className="sheet group-editor" role="dialog" aria-label={t(group ? "grp.editTitle" : "grp.newTitle")} onClick={(e) => e.stopPropagation()} onSubmit={submit}>
        <h2>{t(group ? "grp.editTitle" : "grp.newTitle")}</h2>

        <label className="field">
          <span>{t("grp.name")}</span>
          <input
            className="text-input"
            autoFocus
            placeholder={t("grp.namePlaceholder")}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </label>

        <div className="field group-picker-field">
          <div className="group-picker-head">
            <span>{t("grp.devices")}</span>
            <span className="muted">{t("grp.selectedCount", { n: selected.length })}</span>
          </div>
          {sections.length === 0 ? (
            <div className="group-picker-empty">{t("grp.noEligible")}</div>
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

        <p className="group-editor-note">{t("grp.note")}</p>

        <div className="sheet-footer">
          <div>
            {group && onDelete && (
              <button
                type="button"
                className={`pill${confirmDelete ? " danger" : ""}`}
                onClick={() => {
                  if (confirmDelete) {
                    onDelete(group.id);
                    onClose();
                  } else {
                    setConfirmDelete(true);
                  }
                }}
              >
                <Icon name="trash" size={14} />
                {confirmDelete ? t("grp.deleteConfirm") : t("grp.delete")}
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
    </div>
  );
}
