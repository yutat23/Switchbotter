import { useLayoutEffect, useRef, type ReactNode } from "react";
import "../sheet.css";

interface Props {
  label: string;
  className?: string;
  onClose: () => void;
  children: ReactNode;
}

/** 設定・履歴・編集で共通のモーダル。閉じたら開いた位置にフォーカスを戻す。 */
export function Sheet({ label, className = "", onClose, children }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const backdrop = useRef(false);
  const close = useRef(onClose);
  close.current = onClose;
  useLayoutEffect(() => {
    const dialog = ref.current!;
    const previous = document.activeElement;
    const native = typeof dialog.showModal === "function";
    if (native) dialog.showModal();
    else dialog.setAttribute("open", "");

    const focusable = () => [...dialog.querySelectorAll<HTMLElement>(
      'input:enabled, button:enabled, select:enabled, textarea:enabled, a[href], [tabindex="0"]',
    )].filter((item) => item.tabIndex >= 0 && item.getClientRects().length);
    const initial = dialog.querySelector<HTMLElement>("[data-initial-focus]") ?? focusable()[0];
    initial?.focus({ preventScroll: true });

    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing) return;
      if (e.key === "Escape" && !native) {
        e.preventDefault();
        close.current();
      }
      if (e.key !== "Tab") return;
      const items = focusable();
      const index = items.findIndex((el) => el === document.activeElement);
      if (index === -1 || (e.shiftKey ? index === 0 : index === items.length - 1)) {
        e.preventDefault();
        items[e.shiftKey ? items.length - 1 : 0]?.focus();
      }
    };
    dialog.addEventListener("keydown", onKey);
    return () => {
      dialog.removeEventListener("keydown", onKey);
      if (native) dialog.close();
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true });
    };
  }, []);

  return (
    <dialog
      className={`sheet ${className}`}
      ref={ref}
      role="dialog"
      aria-modal="true"
      aria-label={label}
      onCancel={(e) => { e.preventDefault(); onClose(); }}
      onPointerDown={(e) => {
        const rect = e.currentTarget.getBoundingClientRect();
        backdrop.current = e.target === e.currentTarget && (e.clientX < rect.left || e.clientX > rect.right
          || e.clientY < rect.top || e.clientY > rect.bottom);
      }}
      onClick={(e) => {
        if (backdrop.current && e.target === e.currentTarget) onClose();
        backdrop.current = false;
      }}
    >
      {children}
    </dialog>
  );
}
