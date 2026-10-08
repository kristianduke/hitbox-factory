/* The Hitbox mark, inline rather than an <img>.

   This used to be `<img src={svgUrl} />`, which was fine while the app was
   dark-only: the file's stroke is a baked #ffffff. With a light theme a white
   mark on a white bar is an invisible mark, so the geometry lives here as JSX
   with every colour bound to `currentColor`, and the logo takes its colour from
   whatever text colour its container sets. The arrowhead marker uses
   currentColor for the same reason, in place of the original `context-stroke`:
   broader support, identical result.

   Ported from hitbox-docs, which hit this first. Regenerated from
   src/assets/icons/HitboxLogo_NoText.svg keeping only what was ever visible,
   the "Cube_BW" outline layer. The hidden Inkscape layers (green fills,
   interior shading, the wordmark) and the editor's leftover <defs> are dropped;
   several of those aren't even valid SVG outside Inkscape. */
export function HitboxLogo({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 256 255.99973"
      className={className}
      role="img"
      aria-label="Hitbox"
    >
      <defs>
        <marker overflow="visible" id="hb-logo-arrow" refX="0" refY="0" orient="auto-start-reverse" markerWidth="0.40000001" markerHeight="0.40000001" viewBox="0 0 1 1" preserveAspectRatio="xMidYMid">
          <path fill="currentColor" stroke="currentColor" strokeWidth="1pt" transform="scale(0.5)" d="M 5.77,0 -2.88,5 V -5 Z" />
        </marker>
      </defs>
      <g>
        <g fill="none" stroke="currentColor" strokeLinejoin="round" transform="matrix(3.7795244,0,0,3.7795244,-4.9480873e-6,-4.9480873e-6)">
          <path fill="none" stroke="currentColor" strokeWidth="1.928" strokeLinecap="round" strokeLinejoin="round" markerStart="url(#hb-logo-arrow)" d="m 33.866676,20.631111 -3e-6,13.235557" />
          <path fill="none" stroke="currentColor" strokeWidth="1.928" strokeLinecap="round" strokeLinejoin="round" markerStart="url(#hb-logo-arrow)" d="M 22.364156,40.507647 33.866673,33.866668" />
          <path fill="none" stroke="currentColor" strokeWidth="1.928" strokeLinecap="round" strokeLinejoin="round" markerStart="url(#hb-logo-arrow)" d="M 45.369184,40.507647 33.866673,33.866668" />
          <path fill="currentColor" stroke="none" strokeWidth="1" strokeLinecap="square" strokeLinejoin="miter" d="M 33.867183,5.0115804 8.8757836,19.438451 l 0.00119,1.145306 v 27.71097 l 23.9980184,13.853934 0.992187,0.56165 0.992188,-0.56165 23.995951,-13.853934 v -27.71097 l -1.5e-4,-1.146029 z m 0,4.5821493 L 52.902197,20.583757 33.867183,31.5743 14.830103,20.583757 Z M 12.845728,24.021273 31.882808,35.011816 V 56.993937 L 12.845728,46.00391 Z m 42.040844,0 V 46.00391 L 35.851558,56.993937 v -21.980054 -0.0021 z" />
        </g>
      </g>
    </svg>
  )
}
