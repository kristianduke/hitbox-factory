import { useEffect, useRef, useState } from 'react'
import type { ComponentType, ReactNode } from 'react'
import {
  closestCorners,
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  useDroppable,
  useSensor,
  useSensors,
} from '@dnd-kit/core'
import type {
  ClientRect,
  CollisionDetection,
  DragEndEvent,
  DragOverEvent,
  DragStartEvent,
  KeyboardCoordinateGetter,
  UniqueIdentifier,
} from '@dnd-kit/core'
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { Plus } from 'lucide-react'
import { cx } from '../../lib/cx'
import { ContextMenu, menuPoint } from '../ui/ContextMenu'
import type { ContextMenuEntry, ContextMenuPoint } from '../ui/ContextMenu'

export interface KanbanColumnData<T extends { id: string }> {
  id: string
  title: string
  items: T[]
  /** Per-column colour (any CSS colour) for the bar across the column's top edge. */
  accent?: string
  /** WIP limit. The count reads `n / limit` and turns amber once it's exceeded. */
  limit?: number
  /** Show the "Add" row in this column (when the board has `onAddCard`). Default true. */
  addable?: boolean
  /** Controls in the column's header, before the count: small `IconButton`s or `Button size="sm"`. */
  actions?: ReactNode
}

/** A button beside "Add" in a column's Add row: another way to make a card. */
export interface KanbanAddAction {
  label: string
  /** A lucide icon (or any component taking `size`/`strokeWidth`). */
  icon: ComponentType<{ size?: number; strokeWidth?: number }>
  onSelect: (columnId: string) => void
}

export interface KanbanMove {
  itemId: string
  fromColumnId: string
  toColumnId: string
  /** Index within the destination column, after the move (of the first, for a selection). */
  toIndex: number
  /**
   * Set when the held card was selected: the drag carried the whole selection
   * (its cards in that column), and these are all of them, in board order,
   * `itemId` among them. They sit together from `toIndex`.
   */
  itemIds?: string[]
}

export interface KanbanBoardProps<T extends { id: string }> {
  /** Item ids must be unique across the whole board, and must not collide with column ids. */
  columns: KanbanColumnData<T>[]
  /**
   * Called once per completed drag with the new arrangement. Not called on a
   * cancelled drag. Return `false` to refuse the move: the card goes straight
   * back to where it started.
   */
  onChange: (columns: KanbanColumnData<T>[], move: KanbanMove) => boolean | void
  renderCard: (item: T) => ReactNode
  /**
   * Open a card: on click, or Enter when focused. Space is reserved for
   * picking a card up, so the two never fight. Pair with an `Overlay`.
   */
  onOpenCard?: (item: T) => void
  /**
   * Multi-select: Ctrl/⌘/Shift-click (or Ctrl/⌘+Space) toggles a card instead
   * of opening it. A selection stays in one column: picking a card in another
   * column starts over there. The board works out the new set and reports it;
   * the selection lives with the caller. Dragging a selected card carries the
   * whole selection.
   */
  selectedIds?: ReadonlySet<string>
  onSelectionChange?: (ids: Set<string>) => void
  /** Shows an "Add" row at the foot of each column. */
  onAddCard?: (columnId: string) => void
  /** More buttons in the Add row, beside "Add". Only shown with `onAddCard`. */
  addActions?: KanbanAddAction[]
  /**
   * May `item` go from the column it started in to `toColumnId`? Disallowed
   * columns dim while dragging and won't take the card. Reordering within the
   * card's own column is always allowed. A carried selection needs every card
   * allowed.
   */
  canMove?: (item: T, fromColumnId: string, toColumnId: string) => boolean
  /**
   * Is dropping `item` from `fromColumnId` onto `toColumnId` an action rather
   * than a placement (starting it, say)? Then the whole target column lights
   * up as a drop zone instead of opening a gap, the card waits in its own
   * column until dropped, and the move reports it at the target's foot.
   * Never asked for the card's own column. A carried selection needs it of every card.
   */
  isZoneDrop?: (item: T, fromColumnId: string, toColumnId: string) => boolean
  /**
   * A card's right click menu (also the menu key, Shift+F10): the items that
   * fit that card now. Built when it opens, and again as the card changes.
   */
  cardMenu?: (item: T) => ContextMenuEntry[]
  /** Shown in an empty column. */
  emptyLabel?: ReactNode
  className?: string
}

/**
 * A kanban board: columns of cards, dragged within and between columns.
 *
 * Controlled. While a drag is in flight the board works on a private draft
 * (so cards visibly hop between columns under the pointer), and only reports
 * the result through `onChange` once it's dropped. Escape cancels and throws
 * the draft away. If `columns` change mid-drag the draft follows them; if the
 * held card itself moved or went, the drag cancels. After a drop the draft
 * stays up until `columns` catch up, so a parent that updates a beat later (an
 * optimistic mutation) doesn't flash the card back in its old column, and the
 * drop animation lands on the new spot.
 *
 * Pointer-event drag (dnd-kit), not HTML5 drag-and-drop: Tauri on Windows
 * intercepts HTML5 drag events for its own file drop handling. Keyboard works
 * too: focus a card, Space to lift, arrows to move, Space to drop, Enter to open.
 */
export function KanbanBoard<T extends { id: string }>({
  columns,
  onChange,
  renderCard,
  onOpenCard,
  selectedIds,
  onSelectionChange,
  onAddCard,
  addActions,
  canMove,
  isZoneDrop,
  cardMenu,
  emptyLabel = 'Nothing here',
  className,
}: KanbanBoardProps<T>) {
  const [draft, setDraft] = useState<KanbanColumnData<T>[] | null>(null)
  const [activeId, setActiveId] = useState<string | null>(null)
  // Handlers need the latest draft synchronously; state lags a render behind.
  const draftRef = useRef<KanbanColumnData<T>[] | null>(null)
  const fromColumnRef = useRef<string | null>(null)
  const startRef = useRef<KanbanColumnData<T>[] | null>(null)
  // Everything the drag carries: the held card alone, or the selection it's part of, in board order.
  const [held, setHeld] = useState<T[]>([])
  const heldRef = useRef<T[]>([])
  // Whether the held card was selected, so the move reports `itemIds`.
  const groupRef = useRef(false)
  // Columns the current drag may not enter (from `canMove`). They're hidden from
  // collision detection and keyboard targeting rather than disabled: toggling a
  // droppable's `disabled` mid-drag leaves dnd-kit's measurements stale, and
  // keyboard moves stop finding the columns that *are* allowed.
  const blockedRef = useRef<Set<string>>(new Set())
  // The zone drop column the card is over, if any. A ref too: the keyboard
  // sensor keeps the coordinate getter from the render the drag began in.
  const [zone, setZone] = useState<string | null>(null)
  const zoneRef = useRef<string | null>(null)
  // The last drop, while the draft waits for `columns` to show it.
  const [landing, setLanding] = useState<KanbanMove | null>(null)
  // The card whose right click menu is open, and where.
  const [menu, setMenu] = useState<{ id: string; at: ContextMenuPoint } | null>(null)

  const board = draft ?? columns

  // `columns` changed mid-drag (a run moved a card, a refetch landed). If the
  // held card itself moved or went, the drag no longer means anything: cancel
  // it. Otherwise carry its spot over onto the fresh columns, so the board and
  // the drop both work from what's there now.
  useEffect(() => {
    const current = draftRef.current
    const id = activeId
    if (!id || !current || !startRef.current || startRef.current === columns) return
    // The rest of a carried selection waits in its own column, so it must still be there too.
    const items = heldRef.current.map((i) => findItem(columns, i.id))
    const moved = (i: T | null) => !i || (i.id !== id && columnOf(columns, i.id) !== fromColumnRef.current)
    if (items.some(moved) || columnOf(columns, id) !== fromColumnRef.current) {
      cancelDrag()
      return
    }
    startRef.current = columns
    hold(items as T[])
    blockedRef.current = new Set(columns.filter((c) => !allowed(c.id)).map((c) => c.id))
    commitDraft(carry(columns, current, id))
  }, [columns])

  // Hand back to `columns` once they have the card where it was dropped, or
  // after a moment if they never do (a parent that ignored the move).
  useEffect(() => {
    if (landing && placed(columns, landing)) land()
  }, [columns, landing])
  useEffect(() => {
    if (!landing) return
    const timer = setTimeout(land, LANDING_TIMEOUT_MS)
    return () => clearTimeout(timer)
  }, [landing])

  // The column a droppable belongs to: itself for a column, else the column holding the item.
  const columnOfDroppable = (id: UniqueIdentifier) => columnOf(draftRef.current ?? columns, id)
  const reachable = (id: UniqueIdentifier) => {
    const col = columnOfDroppable(id)
    return !col || !blockedRef.current.has(col)
  }

  // A pointer drag targets the column under the pointer, by x alone, so its
  // header, its Add row and the gutter beside it all count; then the nearest
  // spot in that column. Corners alone flip-flop: a card straddling two
  // columns hops into one, the cards in both shift, the other side is now
  // nearer, and it hops back, over and over, landing wherever the last hop
  // left it. Columns don't move during a drag, so judging by them can't loop.
  // A keyboard drag has no pointer, and its moves are one step at a time.
  const collisionDetection: CollisionDetection = (args) => {
    const open = args.droppableContainers.filter((c) => reachable(c.id))
    if (!args.pointerCoordinates) return closestCorners({ ...args, droppableContainers: open })
    const under = columnAt(draftRef.current ?? columns, args.droppableRects, args.pointerCoordinates.x)
    // Over a column it can't enter, the card waits back where it started.
    const target = under && !blockedRef.current.has(under) ? under : fromColumnRef.current
    return closestCorners({ ...args, droppableContainers: open.filter((c) => columnOfDroppable(c.id) === target) })
  }

  const keyboardCoordinates: KeyboardCoordinateGetter = (event, args) => {
    const all = args.context.droppableContainers
    // ← and → mean "another column". dnd-kit's own test is only `left >
    // collision.left`, and the lifted card (rotated, in the overlay) sits a
    // pixel left of its column, so cards *below* it would count as "to the
    // right" and → would move it down. Excluding its own column fixes that.
    const horizontal = event.code === 'ArrowLeft' || event.code === 'ArrowRight'
    // Over a zone the card is still at home, but it's the zone it steps out of.
    const here = zoneRef.current ?? (args.active ? columnOfDroppable(args.active) : null)
    const keep = (id: UniqueIdentifier) => reachable(id) && !(horizontal && columnOfDroppable(id) === here)
    // A real instance of the same Map subclass (its methods need a true Map
    // underneath), minus blocked columns, which the arrows skip past.
    const Ctor = all.constructor as new (entries: Iterable<[UniqueIdentifier, unknown]>) => typeof all
    const filtered = new Ctor([...all].filter(([id]) => id === args.active || keep(id)))
    return sortableKeyboardCoordinates(event, { ...args, context: { ...args.context, droppableContainers: filtered } })
  }

  const sensors = useSensors(
    // A few px of travel before a drag starts, so clicks on a card still click.
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    // Space only: dnd-kit's default also lifts on Enter, which belongs to opening.
    useSensor(KeyboardSensor, {
      coordinateGetter: keyboardCoordinates,
      keyboardCodes: { start: ['Space'], cancel: ['Escape'], end: ['Space'] },
    }),
  )

  function commitDraft(next: KanbanColumnData<T>[] | null) {
    draftRef.current = next
    setDraft(next)
  }

  function markZone(id: string | null) {
    zoneRef.current = id
    setZone(id)
  }

  function land() {
    setLanding(null)
    commitDraft(null)
  }

  function hold(items: T[]) {
    heldRef.current = items
    setHeld(items)
  }

  // A selection stays in one column: the cards picked elsewhere drop out.
  function toggleSelect(item: T) {
    if (!onSelectionChange) return
    const column = columnOf(board, item.id)
    const next = new Set([...(selectedIds ?? [])].filter((id) => columnOf(board, id) === column))
    if (next.has(item.id)) next.delete(item.id)
    else next.add(item.id)
    onSelectionChange(next)
  }

  function onDragStart({ active }: DragStartEvent) {
    const id = String(active.id)
    // Picked up again before the last drop landed: start from what's on screen.
    const start = draftRef.current ?? columns
    setMenu(null)
    setLanding(null)
    setActiveId(id)
    startRef.current = start
    fromColumnRef.current = columnOf(start, id)
    const item = findItem(start, id)
    // A selected card carries the rest of the selection in its column along.
    const home = start.find((c) => c.id === fromColumnRef.current)
    groupRef.current = !!selectedIds?.has(id)
    hold(item ? (groupRef.current && home ? home.items.filter((i) => selectedIds!.has(i.id)) : [item]) : [])
    blockedRef.current = new Set(item ? start.filter((c) => !allowed(c.id)).map((c) => c.id) : [])
    commitDraft(start)
  }

  // Crossing into another column: move the item there now, so the target
  // column opens a gap for it. Reordering *within* a column is left to the
  // sortable strategy until the drop. Over a zone drop the card goes back
  // home instead, and the zone lights up.
  function onDragOver({ active, over }: DragOverEvent) {
    const current = draftRef.current
    const id = String(active.id)
    const item = current ? findItem(current, id) : null
    const to = current && over ? columnOf(current, over.id) : null
    const zoned = item && to && zoneOf(to) ? to : null
    markZone(zoned)
    if (!over || !current || !item || !to) return
    const from = columnOf(current, active.id)
    if (zoned) {
      if (from !== fromColumnRef.current && startRef.current) commitDraft(carry(current, startRef.current, id))
      return
    }
    if (!from || from === to) return

    const target = current.find((c) => c.id === to)
    // Judged against where the drag began, not where the card is passing through.
    if (!target || !allowed(to)) return

    let index = target.items.length
    const overIndex = target.items.findIndex((i) => i.id === over.id)
    if (overIndex >= 0) {
      const translated = active.rect.current.translated
      const below = translated && translated.top > over.rect.top + over.rect.height / 2
      index = overIndex + (below ? 1 : 0)
    }

    commitDraft(
      current.map((c) => {
        if (c.id === from) return { ...c, items: c.items.filter((i) => i.id !== active.id) }
        if (c.id === to) {
          const items = [...c.items]
          items.splice(index, 0, item)
          return { ...c, items }
        }
        return c
      }),
    )
  }

  function onDragEnd({ active, over }: DragEndEvent) {
    let next = draftRef.current
    const fromColumnId = fromColumnRef.current
    const start = startRef.current ?? columns
    const zoned = zoneRef.current
    const carried = heldRef.current.map((i) => i.id)
    const group = groupRef.current
    reset()
    if (!next || !over || !fromColumnId) return
    const id = String(active.id)

    let move: KanbanMove
    if (zoned && columnOf(next, over.id) === zoned) {
      // Where it lands in a zone doesn't matter: it goes to the foot.
      const items = carried.map((i) => findItem(next!, i))
      const target = next.find((c) => c.id === zoned)
      if (items.some((i) => !i) || !target) return
      move = { itemId: id, fromColumnId, toColumnId: zoned, toIndex: target.items.length }
      next = next.map((c) => {
        const rest = c.items.filter((i) => !carried.includes(i.id))
        return { ...c, items: c.id === zoned ? [...rest, ...(items as T[])] : rest }
      })
    } else {
      const to = columnOf(next, active.id)
      const column = next.find((c) => c.id === to)
      if (!to || !column) return
      const oldIndex = column.items.findIndex((i) => i.id === active.id)
      let toIndex = oldIndex
      const overIndex = column.items.findIndex((i) => i.id === over.id)
      if (overIndex >= 0 && overIndex !== oldIndex) {
        toIndex = overIndex
        next = next.map((c) =>
          c.id === to ? { ...c, items: arrayMove(c.items, oldIndex, overIndex) } : c,
        )
      }
      if (carried.length > 1) {
        // The rest of the selection joins the held card where it landed, in their order.
        const items = carried.map((i) => findItem(next!, i))
        if (items.some((i) => !i)) return
        next = next.map((c) => {
          const rest = c.items.filter((i) => i.id === id || !carried.includes(i.id))
          if (c.id !== to) return rest.length === c.items.length ? c : { ...c, items: rest }
          const at = rest.findIndex((i) => i.id === id)
          toIndex = at
          return { ...c, items: [...rest.slice(0, at), ...(items as T[]), ...rest.slice(at + 1)] }
        })
      }

      // A drop back where it started isn't a change.
      const order = (cols: KanbanColumnData<T>[]) => cols.find((c) => c.id === fromColumnId)?.items.map((i) => i.id).join()
      if (to === fromColumnId && order(start) === order(next)) return
      move = { itemId: id, fromColumnId, toColumnId: to, toIndex }
    }
    if (group) move.itemIds = carried

    if (onChange(next, move) === false) return
    // Keep the dropped arrangement on screen (in this same render, which is
    // the one dnd-kit measures for the drop animation) until `columns` agree.
    commitDraft(next)
    setLanding(move)
  }

  /** May everything held go to `to`? */
  function allowed(to: string) {
    const origin = fromColumnRef.current
    return !canMove || !origin || to === origin || heldRef.current.every((item) => canMove(item, origin, to))
  }

  /** Is dropping what's held on `to` a zone drop? Only ever into another column it may enter. */
  function zoneOf(to: string) {
    const origin = fromColumnRef.current
    return (
      !!isZoneDrop &&
      !!origin &&
      to !== origin &&
      allowed(to) &&
      heldRef.current.every((item) => isZoneDrop(item, origin, to))
    )
  }

  function reset() {
    setActiveId(null)
    setLanding(null)
    fromColumnRef.current = null
    startRef.current = null
    groupRef.current = false
    hold([])
    blockedRef.current = new Set()
    markZone(null)
    commitDraft(null)
  }

  const activeItem = activeId ? findItem(board, activeId) : null
  // The rest of a carried selection: placeholders in their column, ghosts under the held card.
  const companions = activeItem ? held.filter((i) => i.id !== activeItem.id) : []
  const carriedIds = new Set(companions.map((i) => i.id))
  // Gone (deleted, filtered out) while its menu was open: the menu goes too.
  const menuItem = menu ? findItem(board, menu.id) : null

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={collisionDetection}
      onDragStart={onDragStart}
      onDragOver={onDragOver}
      onDragEnd={onDragEnd}
      onDragCancel={reset}
    >
      <div className={cx('flex min-h-0 items-start gap-3 overflow-x-auto pb-2', className)}>
        {board.map((column) => (
          <Column
            key={column.id}
            column={column}
            renderCard={renderCard}
            onOpenCard={onOpenCard}
            selectedIds={selectedIds}
            onToggleSelect={onSelectionChange ? toggleSelect : undefined}
            carriedIds={carriedIds}
            onAddCard={column.addable === false ? undefined : onAddCard}
            addActions={addActions}
            onCardMenu={cardMenu ? (item, at) => setMenu({ id: item.id, at }) : undefined}
            emptyLabel={emptyLabel}
            blocked={activeItem !== null && !allowed(column.id)}
            zone={zone === column.id}
          />
        ))}
      </div>

      <DragOverlay dropAnimation={{ duration: 180, easing: 'ease-out' }}>
        {activeItem &&
          (companions.length > 0 ? (
            <GroupGhost held={activeItem} rest={companions} renderCard={renderCard} />
          ) : (
            <div className="rotate-1 cursor-grabbing shadow-lg shadow-black/40">
              {renderCard(activeItem)}
            </div>
          ))}
      </DragOverlay>

      {cardMenu && (
        <ContextMenu
          at={menuItem ? menu!.at : null}
          onClose={() => setMenu(null)}
          items={menuItem ? cardMenu(menuItem) : []}
          aria-label="Card actions"
        />
      )}
    </DndContext>
  )
}

function Column<T extends { id: string }>({
  column,
  renderCard,
  onOpenCard,
  selectedIds,
  onToggleSelect,
  carriedIds,
  onAddCard,
  addActions = [],
  onCardMenu,
  emptyLabel,
  blocked,
  zone,
}: {
  column: KanbanColumnData<T>
  renderCard: (item: T) => ReactNode
  onOpenCard?: (item: T) => void
  selectedIds?: ReadonlySet<string>
  onToggleSelect?: (item: T) => void
  /** Selected cards riding along with the held one: shown as placeholders. */
  carriedIds: ReadonlySet<string>
  onAddCard?: (columnId: string) => void
  addActions?: KanbanAddAction[]
  onCardMenu?: (item: T, at: ContextMenuPoint) => void
  emptyLabel: ReactNode
  /** A drag is in progress and this column can't take the card. */
  blocked: boolean
  /** The held card is over this column, and dropping it here is an action (a zone drop). */
  zone: boolean
}) {
  // The list itself is a drop target, so an empty column can still receive.
  const { setNodeRef, isOver } = useDroppable({ id: column.id })
  const count = column.items.length
  const over = column.limit !== undefined && count > column.limit

  return (
    <section
      aria-label={column.title}
      aria-disabled={blocked || undefined}
      data-drop-zone={zone || undefined}
      className={cx(
        'relative flex max-h-full w-72 shrink-0 flex-col border transition-[opacity,background-color,border-color] duration-200',
        // A zone drop: the whole column is the target, like a file drop zone.
        zone ? 'border-dashed border-accent bg-accent-fill' : 'border-line bg-raised/60',
        blocked && 'opacity-40',
      )}
    >
      {column.accent && (
        <span
          aria-hidden="true"
          className="absolute inset-x-0 -top-px h-0.5"
          style={{ background: column.accent }}
        />
      )}

      <header className="flex items-center justify-between gap-2 border-b border-line px-3 py-2.5">
        <h3 className="truncate text-xs font-medium uppercase tracking-wider text-fg-muted">
          {column.title}
        </h3>
        <span className="flex shrink-0 items-center gap-2">
          {column.actions}
          <span
            className={cx('font-mono text-[11px]', over ? 'text-warn' : 'text-fg-faint')}
            title={over ? 'Over the WIP limit' : undefined}
          >
            {column.limit !== undefined ? `${count} / ${column.limit}` : count}
          </span>
        </span>
      </header>

      <SortableContext items={column.items.map((i) => i.id)} strategy={verticalListSortingStrategy}>
        <div
          ref={setNodeRef}
          className={cx(
            'flex min-h-24 flex-col gap-2 overflow-y-auto p-2 transition-colors',
            isOver && count === 0 && !zone && 'bg-fill',
          )}
        >
          {column.items.map((item) => (
            <SortableItem
              key={item.id}
              id={item.id}
              onOpen={onOpenCard ? () => onOpenCard(item) : undefined}
              selected={selectedIds?.has(item.id) ?? false}
              carried={carriedIds.has(item.id)}
              onToggleSelect={onToggleSelect ? () => onToggleSelect(item) : undefined}
              onMenu={onCardMenu ? (at) => onCardMenu(item, at) : undefined}
            >
              {renderCard(item)}
            </SortableItem>
          ))}
          {count === 0 && (
            <p className="flex items-center justify-center border border-dashed border-line py-6 text-xs text-fg-dim">
              {emptyLabel}
            </p>
          )}
        </div>
      </SortableContext>

      {onAddCard && (
        <div className="flex border-t border-line">
          <AddButton icon={Plus} label="Add" onClick={() => onAddCard(column.id)} className="flex-1" />
          {addActions.map((a) => (
            <AddButton
              key={a.label}
              icon={a.icon}
              label={a.label}
              onClick={() => a.onSelect(column.id)}
              className="border-l border-line"
            />
          ))}
        </div>
      )}
    </section>
  )
}

function AddButton({
  icon: Icon,
  label,
  onClick,
  className,
}: {
  icon: KanbanAddAction['icon']
  label: string
  onClick: () => void
  className?: string
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cx(
        'flex items-center gap-1.5 px-3 py-2 text-xs text-fg-faint transition hover:bg-fill hover:text-fg',
        className,
      )}
    >
      <Icon size={13} strokeWidth={1.75} aria-hidden="true" />
      {label}
    </button>
  )
}

function SortableItem({
  id,
  onOpen,
  selected,
  carried,
  onToggleSelect,
  onMenu,
  children,
}: {
  id: UniqueIdentifier
  onOpen?: () => void
  selected: boolean
  /** Part of a carried selection, but not the card held: a placeholder like the held one. */
  carried: boolean
  onToggleSelect?: () => void
  onMenu?: (at: ContextMenuPoint) => void
  children: ReactNode
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id,
  })

  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={cx(
        'relative cursor-grab touch-none focus-visible:ring-1 focus-visible:ring-accent-line',
        // The card stays in the list as a placeholder while the overlay is carried.
        (isDragging || carried) && 'opacity-30',
        // An outline outside the card and an accent wash over it, so its own
        // border and fill stay as they are. Never with `outline-none`: in
        // Tailwind 4 that sets the outline style to none and hides the outline.
        selected
          ? 'outline-2 outline-offset-2 outline-accent after:pointer-events-none after:absolute after:inset-0 after:bg-accent-fill'
          : 'outline-none',
      )}
      {...attributes}
      aria-selected={onToggleSelect ? selected : undefined}
      {...listeners}
      // After the spreads: these wrap dnd-kit's own keydown rather than replace it.
      onKeyDown={(e) => {
        // Ctrl/⌘+Space selects; plain Space is the drag lift, so it must not reach dnd-kit.
        if (e.key === ' ' && (e.ctrlKey || e.metaKey) && onToggleSelect) {
          e.preventDefault()
          onToggleSelect()
          return
        }
        listeners?.onKeyDown?.(e)
        if (e.key === 'Enter' && onOpen && !isDragging) {
          e.preventDefault()
          onOpen()
        }
      }}
      // The 5px activation distance means a drag never ends in a click here.
      onClick={(e) => {
        if ((e.ctrlKey || e.metaKey || e.shiftKey) && onToggleSelect) onToggleSelect()
        else onOpen?.()
      }}
      // Right click: the pointer sensor only lifts on the primary button, so no drag starts.
      onContextMenu={
        onMenu
          ? (e) => {
              e.preventDefault()
              onMenu(menuPoint(e))
            }
          : undefined
      }
    >
      {children}
    </div>
  )
}

/** The most cards drawn in a carried selection's ghost; its count says how many in all. */
const MAX_GHOSTS = 4

/** How far each card behind is offset in a selection's ghost, in px. */
const GHOST_STEP = 6

/**
 * A carried selection under the pointer: the held card on top, the others
 * stacked behind it a step down and right each, and the count in a corner.
 */
function GroupGhost<T extends { id: string }>({
  held,
  rest,
  renderCard,
}: {
  held: T
  rest: T[]
  renderCard: (item: T) => ReactNode
}) {
  const behind = rest.slice(0, MAX_GHOSTS - 1)
  return (
    <div data-group-ghost className="relative rotate-1 cursor-grabbing">
      {/* Deepest first, so each paints over the one behind it. */}
      {behind
        .map((item, i) => (
          <div
            key={item.id}
            data-ghost
            aria-hidden="true"
            className="absolute inset-0 overflow-hidden shadow-lg shadow-black/40"
            style={{ transform: `translate(${(i + 1) * GHOST_STEP}px, ${(i + 1) * GHOST_STEP}px)` }}
          >
            {renderCard(item)}
          </div>
        ))
        .reverse()}
      <div data-ghost className="relative shadow-lg shadow-black/40">
        {renderCard(held)}
      </div>
      <span
        aria-label={`${rest.length + 1} cards`}
        className="absolute -top-2 -right-2 bg-accent px-1.5 py-0.5 font-mono text-[11px] leading-none text-canvas"
      >
        {rest.length + 1}
      </span>
    </div>
  )
}

/** How long a dropped draft waits for `columns` to catch up before giving way. */
const LANDING_TIMEOUT_MS = 500

/** Do `columns` show `move` done? Another column only needs the cards there; a reorder needs the index too. */
function placed<T extends { id: string }>(columns: KanbanColumnData<T>[], move: KanbanMove): boolean {
  const items = columns.find((c) => c.id === move.toColumnId)?.items ?? []
  const ids = move.itemIds ?? [move.itemId]
  if (!ids.every((id) => items.some((i) => i.id === id))) return false
  return move.fromColumnId !== move.toColumnId || items.findIndex((i) => i.id === ids[0]) === move.toIndex
}

/** The column holding `id`, or `id` itself, when it's a column (an empty-column drop). */
function columnOf<T extends { id: string }>(
  columns: KanbanColumnData<T>[],
  id: UniqueIdentifier,
): string | null {
  if (columns.some((c) => c.id === id)) return String(id)
  return columns.find((c) => c.items.some((i) => i.id === id))?.id ?? null
}

/**
 * `columns` with the item `id` put where `draft` has it: the same column,
 * after the same neighbour (or at the same index, if that neighbour has gone).
 */
function carry<T extends { id: string }>(
  columns: KanbanColumnData<T>[],
  draft: KanbanColumnData<T>[],
  id: string,
): KanbanColumnData<T>[] {
  const to = columnOf(draft, id)
  const item = findItem(columns, id)
  if (!to || !item || !columns.some((c) => c.id === to)) return columns
  const there = draft.find((c) => c.id === to)?.items ?? []
  const at = there.findIndex((i) => i.id === id)
  const before = there[at - 1]?.id
  return columns.map((c) => {
    const items = c.items.filter((i) => i.id !== id)
    if (c.id !== to) return items.length === c.items.length ? c : { ...c, items }
    const after = before ? items.findIndex((i) => i.id === before) + 1 : 0
    items.splice(after > 0 ? after : Math.min(at, items.length), 0, item)
    return { ...c, items }
  })
}

/**
 * Cancels the drag in flight. dnd-kit has no call for it, but its sensors all
 * cancel on Escape (listening on the document), so send one there. It goes no
 * further: page-level Escape handlers (clearing a selection) aren't meant to hear it.
 */
function cancelDrag() {
  document.addEventListener('keydown', (e) => e.stopPropagation(), { once: true })
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }))
}

/** The column at `x`, or the nearest one across when `x` falls between columns or off the board. */
function columnAt<T extends { id: string }>(
  columns: KanbanColumnData<T>[],
  rects: Map<UniqueIdentifier, ClientRect>,
  x: number,
): string | null {
  let best: string | null = null
  let bestDistance = Infinity
  for (const c of columns) {
    const rect = rects.get(c.id)
    if (!rect) continue
    const distance = Math.max(rect.left - x, 0, x - rect.right)
    if (distance < bestDistance) {
      best = c.id
      bestDistance = distance
    }
  }
  return best
}

function findItem<T extends { id: string }>(columns: KanbanColumnData<T>[], id: string): T | null {
  for (const c of columns) {
    const item = c.items.find((i) => i.id === id)
    if (item) return item
  }
  return null
}
