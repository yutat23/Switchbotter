import type { ReactNode } from "react";
import { useI18n } from "../i18n";
import { Spinner } from "./Controls";
import { Icon, type IconName } from "./Icon";
import { MenuTrigger } from "./SortableGrid";

export interface FavoriteProps {
  favorite: boolean;
  onFavorite: () => void;
}

interface Props extends FavoriteProps {
  icon: IconName;
  name: string;
  type?: string;
  sub: ReactNode;
  busy?: boolean;
  disabled?: boolean;
  onToggle?: () => void;
  on?: boolean;
  children?: ReactNode;
}

/** 機器・リモコン・グループ共通の操作位置を揃える */
export function TileHeader({ icon, name, type, sub, busy, disabled, onToggle, on, favorite, onFavorite, children }: Props) {
  const { t } = useI18n();
  return (
    <header className="tile-head">
      {onToggle ? (
        <button
          className="tile-icon clickable"
          disabled={disabled}
          aria-label={`${name} · ${t(on ? "dev.turnOff" : "dev.turnOn")}`}
          aria-pressed={on}
          title={t(on ? "dev.turnOff" : "dev.turnOn")}
          onClick={onToggle}
        >
          <Icon name={icon} size={22} />
        </button>
      ) : (
        <div className="tile-icon"><Icon name={icon} size={22} /></div>
      )}
      <div className="tile-label">
        <MenuTrigger name={name} type={type} />
        <div className="tile-sub">{sub}</div>
      </div>
      <div className="tile-head-right">
        <button
          className="favorite-btn"
          title={t(favorite ? "menu.removeFav" : "menu.addFav")}
          aria-label={`${name} · ${t(favorite ? "menu.removeFav" : "menu.addFav")}`}
          aria-pressed={favorite}
          onClick={onFavorite}
        >
          <Icon name="star" size={16} />
        </button>
        {children}
      </div>
      {busy && <Spinner size={12} />}
    </header>
  );
}
