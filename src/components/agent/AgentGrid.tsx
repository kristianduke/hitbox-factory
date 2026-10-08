import { Children, useLayoutEffect, useRef, useState } from 'react'
import { cx } from '../../lib/cx'

/** Narrower than this and a transcript stops reading well. */
export const TILE_MIN_WIDTH = 420
/** Shorter than this and the grid scrolls instead of squeezing tiles further. */
export const TILE_MIN_HEIGHT = 260
/** A tile more than twice as wide as tall (or the reverse) only counts the useful part. */
const MAX_STRETCH = 2
const GAP = 12

export type GridLayout = { columns: number; rows: number; tileHeight: number }

/**
 * How `count` tiles best fill a `width` × `height` area: every column count
 * whose tiles stay readable is tried, and the one giving each tile the most
 * usable room on screen wins (area, with anything past 2:1 either way not
 * counted).
 * Wide screens (21:9 and up) get more columns side by side; past what fits,
 * rows keep a minimum height and the grid scrolls.
 */
export function gridLayout(count: number, width: number, height: number, gap = GAP): GridLayout {
  if (count <= 0 || width <= 0 || height <= 0) return { columns: 1, rows: 0, tileHeight: TILE_MIN_HEIGHT }
  let best: (GridLayout & { score: number }) | null = null
  for (let columns = 1; columns <= count; columns++) {
    const tileWidth = (width - (columns - 1) * gap) / columns
    // One column is always allowed, however narrow the window.
    if (columns > 1 && tileWidth < TILE_MIN_WIDTH) break
    const rows = Math.ceil(count / columns)
    const tileHeight = Math.max(TILE_MIN_HEIGHT, (height - (rows - 1) * gap) / rows)
    const usable = Math.min(tileWidth, tileHeight * MAX_STRETCH) * Math.min(tileHeight, tileWidth * MAX_STRETCH)
    // Once rows hit their minimum the grid scrolls: the more of it on screen, the better.
    const onScreen = Math.min(1, height / (rows * tileHeight + (rows - 1) * gap))
    const score = usable * onScreen
    if (!best || score > best.score) best = { columns, rows, tileHeight, score }
  }
  const { columns, rows, tileHeight } = best!
  return { columns, rows, tileHeight: Math.floor(tileHeight) }
}

/**
 * Lays its children out as a grid sized to the space it has, re-fitting as
 * the window (or the number of children) changes. Fills its parent's height.
 */
export function AgentGrid({ children, className }: { children: React.ReactNode; className?: string }) {
  const ref = useRef<HTMLDivElement>(null)
  const size = useContentSize(ref)
  const count = Children.count(children)
  const layout = gridLayout(count, size.width, size.height)

  return (
    <div ref={ref} className={cx('h-full overflow-y-auto p-3', className)}>
      {size.width > 0 && (
        <div
          data-columns={layout.columns}
          className="grid"
          style={{
            gap: GAP,
            gridTemplateColumns: `repeat(${layout.columns}, minmax(0, 1fr))`,
            gridAutoRows: `${layout.tileHeight}px`,
          }}
        >
          {children}
        </div>
      )}
    </div>
  )
}

/** The element's content box (inside padding and scrollbar), kept current. */
function useContentSize(ref: React.RefObject<HTMLElement | null>) {
  const [size, setSize] = useState({ width: 0, height: 0 })
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const measure = () => {
      const style = getComputedStyle(el)
      const width = el.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
      const height = el.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom)
      setSize((s) => (s.width === width && s.height === height ? s : { width, height }))
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [ref])
  return size
}
