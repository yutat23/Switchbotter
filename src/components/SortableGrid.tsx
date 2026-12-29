import { useEffect, useRef, type MouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { moveItem } from "../prefs";
import { useI18n } from "../i18n";
import { Icon } from "./Icon";

/** ボタンやスライダーの上で押したときはドラッグを始めない */
const INTERACTIVE = "button:not(.scene):not(.tile-menu), input, select, textarea, a, [data-no-dnd]";

export interface MenuTarget {
  id: string;
  ids: string[];
  x: number;
  y: number;
  anchor: HTMLElement;
}

/** マウスの右ボタンがない場合も、機器名またはシーンの「…」から開ける。 */
export function MenuTrigger({ name, type, scene }: { name: string; type?: string; scene?: boolean }) {
  const { t } = useI18n();
  const label = t("menu.options", { name });
  return (
    <button type="button" className={scene ? "scene-menu" : "tile-menu"} aria-haspopup="menu"
      aria-label={label} title={type ? `${name} (${type})` : label}>
      {!scene && <span className="tile-name">{name}</span>}
      <Icon name={scene ? "more" : "down"} size={scene ? 18 : 12} />
    </button>
  );
}

interface Props {
  ids: string[];
  renderItem: (id: string) => ReactNode;
  onReorder: (ids: string[]) => void;
  onContextMenu?: (menu: MenuTarget) => void;
  className?: string;
}

function closestSlot(rects: DOMRect[], x: number, y: number) {
  let closest = 0;
  let min = Infinity;
  for (const [i, r] of rects.entries()) {
    const d = (x - r.left - r.width / 2) ** 2 + (y - r.top - r.height / 2) ** 2;
    if (d < min) {
      closest = i;
      min = d;
    }
  }
  return closest;
}

/** ドラッグ中だけ位置を測る。タイルの状態更新では位置の再計算やイベント登録を行わない。 */
function trackDrag(
  e: ReactPointerEvent<HTMLDivElement>,
  tile: HTMLElement,
  drop: (from: number, to: number) => void,
  done: (dragged: boolean) => void,
) {
  const grid = e.currentTarget;
  const { pointerId, clientX: x, clientY: y } = e;
  const scroller = grid.closest<HTMLElement>(".content");
  const top = scroller?.scrollTop ?? 0;
  const items = Array.from(grid.children) as HTMLElement[];
  const from = items.indexOf(tile);
  const listeners = new AbortController();
  const options = { signal: listeners.signal };
  let point = e.nativeEvent;
  let rects: DOMRect[] | undefined;
  let to = from;
  let frame = 0;

  function paint() {
    frame = 0;
    if (!rects) return;
    if (scroller) {
      const area = scroller.getBoundingClientRect();
      const step = point.clientY < area.top + 36 ? -10 : point.clientY > area.bottom - 36 ? 10 : 0;
      const before = scroller.scrollTop;
      if (step) scroller.scrollTop += step;
      if (before !== scroller.scrollTop) frame = requestAnimationFrame(paint);
    }
    const dx = point.clientX - x;
    const dy = point.clientY - y + (scroller?.scrollTop ?? 0) - top;
    const origin = rects[from];
    const next = closestSlot(rects, origin.left + origin.width / 2 + dx, origin.top + origin.height / 2 + dy);
    tile.style.transform = `translate(${dx}px,${dy}px)`;
    if (next === to) return;
    to = next;
    for (let i = 0; i < items.length; i++) {
      if (i === from) continue;
      const index = i > from && i <= to ? i - 1 : i < from && i >= to ? i + 1 : i;
      const slot = rects[index];
      const old = rects[i];
      items[i].style.transform = `translate(${slot.left - old.left}px,${slot.top - old.top}px)`;
    }
  }

  const cancel = () => {
    listeners.abort();
    done(!!rects);
    cancelAnimationFrame(frame);
    if (!rects) return;
    if (grid.hasPointerCapture(pointerId)) grid.releasePointerCapture(pointerId);
    grid.classList.remove("sorting");
    tile.classList.remove("dragging");
    for (const item of items) item.style.transform = "";
    rects = undefined;
  };
  window.addEventListener("pointermove", (event) => {
    if (event.pointerId !== pointerId) return;
    if (!rects) {
      if (Math.hypot(event.clientX - x, event.clientY - y) < 6) return;
      if (!tile.isConnected || !grid.isConnected) return cancel();
      rects = items.map((node) => node.getBoundingClientRect());
      grid.setPointerCapture(pointerId);
      grid.classList.add("sorting");
      tile.classList.add("dragging");
    }
    point = event;
    if (!frame) frame = requestAnimationFrame(paint);
  }, options);
  window.addEventListener("pointerup", (event) => {
    if (event.pointerId !== pointerId) return;
    if (!rects) return cancel();
    point = event;
    cancelAnimationFrame(frame);
    paint();
    cancel();
    if (from !== to && items.length === grid.children.length && items.every((item, i) => grid.children[i] === item)) {
      drop(from, to);
    }
  }, options);
  window.addEventListener("pointercancel", cancel, options);
  window.addEventListener("keydown", (event) => { if (event.key === "Escape") cancel(); }, options);
  window.addEventListener("resize", cancel, options);
  window.addEventListener("blur", cancel, options);
  return cancel;
}

export function SortableGrid({ ids, renderItem, onReorder, onContextMenu, className = "grid" }: Props) {
  const stop = useRef<() => void>();
  const dragged = useRef(false);
  useEffect(() => () => stop.current?.(), []);
  const open = (anchor: HTMLElement, point?: MouseEvent) => {
    const id = anchor.closest<HTMLElement>(".sortable")?.dataset.id;
    if (!id || !onContextMenu) return;
    const rect = anchor.getBoundingClientRect();
    const pointer = point && (point.clientX !== 0 || point.clientY !== 0);
    onContextMenu({ id, ids, anchor, x: pointer ? point.clientX : rect.left, y: pointer ? point.clientY : rect.bottom + 4 });
  };
  return (
    <div
      className={className}
      onPointerDown={(e) => {
        if (e.button !== 0 || !e.isPrimary) return;
        stop.current?.();
        dragged.current = false;
        if (ids.length < 2) return;
        const target = e.target as Element;
        const tile = target.closest<HTMLElement>(".sortable");
        if (!tile || tile.parentElement !== e.currentTarget || target.closest(INTERACTIVE)) return;
        stop.current = trackDrag(e, tile, (from, to) => onReorder(moveItem(ids, from, to)), (moved) => {
          stop.current = undefined;
          dragged.current = moved;
        });
      }}
      onClickCapture={(e) => {
        // Escape で中止して元の位置で離した場合も、シーンを誤実行しない。
        // キーボード操作や次の押下は通常どおり受け付ける。
        if (dragged.current && e.detail > 0) {
          e.preventDefault();
          e.stopPropagation();
        }
      }}
      onClick={(e) => {
        const trigger = (e.target as Element).closest<HTMLElement>(".scene-menu, .tile-menu");
        if (trigger) open(trigger);
      }}
      onContextMenu={(e) => {
        const target = e.target as Element;
        const item = target.closest<HTMLElement>(".sortable");
        if (!onContextMenu || !item || target.closest("input, textarea")) return;
        e.preventDefault();
        open(item.querySelector<HTMLElement>('[aria-haspopup="menu"]') ?? item, e);
      }}
      onKeyDown={(e) => {
        if (!onContextMenu || !(e.key === "ContextMenu" || (e.shiftKey && e.key === "F10"))) return;
        const target = e.target as HTMLElement;
        if (target.closest("input:not([type=range]),textarea")) return;
        e.preventDefault();
        open(target);
      }}
    >
      {ids.map((id) => <div key={id} className="sortable" data-id={id}>{renderItem(id)}</div>)}
    </div>
  );
}
