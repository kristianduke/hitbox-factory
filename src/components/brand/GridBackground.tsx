/**
 * Faint graph-paper grid drawn behind the app chrome (the "hitbox" texture).
 * Purely decorative and non-interactive; render it as the first child of a
 * `relative` container, with the real content in a sibling `relative` wrapper.
 * The container must not scroll itself: the grid is as tall as its box, not
 * its scroll height. Put a scroller inside the container instead, and the grid
 * stays behind it for the whole page.
 *
 * A real inline <svg> rather than the data-URI background-image this used to
 * be: that had `stroke='white'` baked into the URL, which can't follow a theme,
 * and a white grid on a white page is no grid at all. Both the stroke and the
 * opacity are tokens: white at 5% on near-black, black at 4% on white.
 */
export function GridBackground() {
  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true">
      <svg className="h-full w-full" style={{ opacity: 'var(--opacity-grid)' }}>
        <defs>
          {/* 40×40 cells, the same size the data-URI tiled at. */}
          <pattern id="hb-grid" width="40" height="40" patternUnits="userSpaceOnUse">
            <path
              d="M 40 0 L 0 0 0 40"
              fill="none"
              stroke="var(--color-grid-line)"
              strokeWidth="1"
            />
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill="url(#hb-grid)" />
      </svg>
    </div>
  )
}
