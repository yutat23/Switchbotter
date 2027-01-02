import { useState, type ReactNode } from "react";
import type { quickViews } from "../home";
import { useI18n } from "../i18n";
import type { StatusMap } from "../status";
import { Icon } from "./Icon";

interface RetryProps {
  ids: string[];
  statuses: StatusMap;
  retry: (ids: string[]) => void;
}

export function RetryFailed({ ids, statuses, retry }: RetryProps) {
  const { t } = useI18n();
  if (!ids.length) return null;
  return (
    <div className="refresh-warning" role="status">
      <Icon name="alert" size={16} />
      <span>{t("home.statusFailed")}</span>
      <button className="pill" disabled={ids.some((id) => statuses[id]?.loading)} onClick={() => retry(ids)}>
        <Icon name="refresh" size={14} />{t("home.retryFailed", { n: ids.length })}
      </button>
    </div>
  );
}

const filters = [
  ["attention", "attention.all"],
  ["warning", "attention.warning"],
  ["battery", "attention.battery"],
  ["failed", "home.unavailable"],
] as const;

/** 検索に一致する機器だけを数える。一台に複数の理由があるときも合計では一台。 */
export function Attention({ ids, statuses, retry, quick, grid }: RetryProps & {
  quick: ReturnType<typeof quickViews>;
  grid: (ids: string[]) => ReactNode;
}) {
  const { t } = useI18n();
  const [selected, setSelected] = useState<(typeof filters)[number][0]>("attention");
  const options = filters.map(([key, label]) => ({
    key, label, members: ids.filter((id) => quick[key].has(id)),
  })).filter((item) => item.members.length);
  const current = options.find(({ key }) => key === selected) ?? options[0];
  return (
    <>
      <div className="attention-filters" role="group" aria-label={t("view.attention")}>
        {options.map(({ key, label, members }) => (
          <button className="pill" key={key} aria-pressed={key === current.key} onClick={() => setSelected(key)}>
            {t(label)} <span>{members.length}</span>
          </button>
        ))}
      </div>
      <RetryFailed ids={current.members.filter((id) => quick.failed.has(id))} statuses={statuses} retry={retry} />
      {grid(current.members)}
    </>
  );
}
