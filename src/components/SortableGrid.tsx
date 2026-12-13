import { useState, type MouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import {
  closestCenter,
  DndContext,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import { arrayMove, rectSortingStrategy, SortableContext, useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";

/** ボタンやスライダーの上で押したときはドラッグを始めない */
const INTERACTIVE = "button:not(.scene), input, select, textarea, a, [data-no-dnd]";

class TilePointerSensor extends PointerSensor {
  static activators = [
    {
      eventName: "onPointerDown" as const,
      handler: ({ nativeEvent }: ReactPointerEvent) => {
        if (nativeEvent.button !== 0) return false;
        return !(nativeEvent.target as Element | null)?.closest(INTERACTIVE);
      },
    },
  ];
}

interface Props {
  ids: string[];
  renderItem: (id: string) => ReactNode;
  onReorder: (ids: string[]) => void;
  onContextMenu?: (id: string, e: MouseEvent) => void;
  className?: string;
}

/** ドラッグ＆ドロップで並べ替えられるグリッド */
export function SortableGrid({ ids, renderItem, onReorder, onContextMenu, className = "grid" }: Props) {
  const sensors = useSensors(useSensor(TilePointerSensor, { activationConstraint: { distance: 6 } }));
  const [active, setActive] = useState<string | null>(null);

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    setActive(null);
    if (!over || active.id === over.id) return;
    const from = ids.indexOf(String(active.id));
    const to = ids.indexOf(String(over.id));
    if (from < 0 || to < 0) return;
    onReorder(arrayMove(ids, from, to));
  };

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      onDragStart={(e) => setActive(String(e.active.id))}
      onDragEnd={onDragEnd}
      onDragCancel={() => setActive(null)}
    >
      <SortableContext items={ids} strategy={rectSortingStrategy}>
        <div className={`${className}${active ? " sorting" : ""}`}>
          {ids.map((id) => (
            <SortableItem key={id} id={id} onContextMenu={onContextMenu}>
              {renderItem(id)}
            </SortableItem>
          ))}
        </div>
      </SortableContext>
    </DndContext>
  );
}

function SortableItem({
  id,
  onContextMenu,
  children,
}: {
  id: string;
  onContextMenu?: (id: string, e: MouseEvent) => void;
  children: ReactNode;
}) {
  const { listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id });
  return (
    <div
      ref={setNodeRef}
      className={`sortable${isDragging ? " dragging" : ""}`}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      onContextMenu={onContextMenu ? (e) => onContextMenu(id, e) : undefined}
      {...listeners}
    >
      {children}
    </div>
  );
}
