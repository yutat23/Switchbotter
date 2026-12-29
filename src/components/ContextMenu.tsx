import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Icon, type IconName } from "./Icon";
import type { MenuTarget } from "./SortableGrid";

export type MenuEntry =
  | { label: string; icon?: IconName; onSelect: () => void; danger?: boolean }
  | "separator";

/** 右クリック・機器名・キーボードから共通の操作を提供する。 */
export function ContextMenu({
  target,
  items,
  onClose,
}: {
  target: MenuTarget;
  items: MenuEntry[];
  onClose: () => void;
}) {
  const { x, y, anchor } = target;
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: x, top: y });

  // 画面からはみ出さないように位置を調整
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const rect = anchor.getBoundingClientRect();
    const roomBelow = window.innerHeight - el.offsetHeight - 6;
    const above = rect.top - el.offsetHeight - 4;
    const top = y > roomBelow && above >= 6 ? above : Math.min(y, roomBelow);
    setPos({
      left: Math.max(6, Math.min(x, window.innerWidth - el.offsetWidth - 6)),
      top: Math.max(6, top),
    });
    if (anchor.hasAttribute("aria-haspopup")) anchor.setAttribute("aria-expanded", "true");
    el.querySelector<HTMLElement>('[role="menuitem"]')?.focus({ preventScroll: true });
    return () => { anchor.removeAttribute("aria-expanded"); };
  }, [x, y, anchor]);

  const dismiss = () => {
    if (anchor.isConnected) anchor.focus({ preventScroll: true });
    onClose();
  };

  useEffect(() => {
    const origin = anchor.getBoundingClientRect();
    const close = (e: Event) => {
      if (e.target instanceof Node && ref.current?.contains(e.target)) return;
      if (e.target instanceof Node && anchor.hasAttribute("aria-haspopup") && anchor.contains(e.target)) return;
      if (e.type === "scroll") {
        // 画面外の項目にフォーカスした直後には、既に完了したスクロールの通知が届く。
        const rect = anchor.getBoundingClientRect();
        if (rect.x === origin.x && rect.y === origin.y) return;
      }
      onClose();
    };
    window.addEventListener("pointerdown", close);
    window.addEventListener("focusin", close);
    window.addEventListener("blur", close);
    window.addEventListener("resize", close);
    document.addEventListener("scroll", close, true);
    return () => {
      window.removeEventListener("pointerdown", close);
      window.removeEventListener("focusin", close);
      window.removeEventListener("blur", close);
      window.removeEventListener("resize", close);
      document.removeEventListener("scroll", close, true);
    };
  }, [onClose, anchor]);

  return (
    <div ref={ref} className="context-menu" style={pos} role="menu"
      aria-label={anchor.getAttribute("aria-label") ?? undefined}
      onKeyDown={(e) => {
        if (e.key === "Escape" || e.key === "Tab") {
          if (e.key === "Escape") e.preventDefault();
          e.stopPropagation();
          dismiss();
          return;
        }
        const buttons = [...e.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]')];
        const i = buttons.indexOf(document.activeElement as HTMLElement);
        const n = buttons.length;
        const next = e.key === "Home" ? 0 : e.key === "End" ? n - 1 :
          e.key === "ArrowDown" ? (i + 1) % n : e.key === "ArrowUp" ? (i + n - 1) % n : -1;
        if (next < 0) return;
        e.preventDefault();
        buttons[next]?.focus();
      }}
    >
      {items.map((item, i) =>
        item === "separator" ? (
          <div key={i} className="menu-sep" role="separator" />
        ) : (
          <button
            key={i}
            role="menuitem"
            tabIndex={-1}
            className={`menu-item${item.danger ? " danger" : ""}`}
            onClick={() => {
              dismiss();
              item.onSelect();
            }}
          >
            <span className="menu-icon">{item.icon && <Icon name={item.icon} size={14} />}</span>
            {item.label}
          </button>
        ),
      )}
    </div>
  );
}
