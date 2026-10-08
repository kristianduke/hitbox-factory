import { useId } from 'react'

/* Factory's mark: the Hitbox cube with a bot cut into it, inline so every
   colour follows `currentColor` (the source, src/assets/brand/factory-logo.svg,
   is white-only and would vanish on the light theme's bar). The mask stays
   black and white: masks read luminance, not colour. Its id is per instance,
   so two logos on a page don't share one. */
export function FactoryLogo({ className }: { className?: string }) {
  const cut = `factory-cut-${useId().replace(/:/g, '')}`
  const bot = (
    <>
      <path d="M12 8V4H8" />
      <rect x="4" y="8" width="16" height="12" rx="2" />
      <path d="M2 14h2" />
      <path d="M20 14h2" />
      <path d="M15 13v2" />
      <path d="M9 13v2" />
    </>
  )
  return (
    <svg viewBox="0 0 255.9998 255.9998" className={className} role="img" aria-label="Factory">
      <defs>
        <mask id={cut} maskUnits="userSpaceOnUse" x="-40" y="-40" width="150" height="150">
          <rect x="-40" y="-40" width="150" height="150" fill="#fff" />
          <g transform="matrix(1.6708 0 0 1.6708 13.8167 12.0667)" fill="#000" stroke="#000" strokeWidth="4.1111" strokeLinecap="round" strokeLinejoin="round">
            {bot}
          </g>
        </mask>
      </defs>
      <g transform="scale(3.7795244)">
        <g mask={`url(#${cut})`}>
          <path
            d="M 33.866673,7.3027483 56.871694,20.584708 V 47.148624 L 33.866673,60.430584 10.86161,47.148624 V 20.584708 Z M 33.867183,9.5937297 52.902197,20.583757 33.867183,31.5743 14.830103,20.583757 Z M 12.845728,24.021273 31.882808,35.011816 V 56.993937 L 12.845728,46.00391 Z M 54.886572,24.021273 V 46.00391 L 35.851558,56.993937 V 35.011816 Z"
            fill="currentColor"
            fillRule="evenodd"
          />
        </g>
        <path
          d="M 33.867183,5.0115804 8.8757836,19.438451 l 0.00119,1.145306 v 27.71097 l 23.9980184,13.853934 0.992187,0.56165 0.992188,-0.56165 23.995951,-13.853934 v -27.71097 l -1.5e-4,-1.146029 z M 33.867183,9.5937297 12.845728,21.730489 V 46.00391 L 33.867183,58.140669 54.886572,46.00391 V 21.730489 Z"
          fill="currentColor"
          fillRule="evenodd"
        />
        <g transform="matrix(1.6708 0 0 1.6708 13.8167 12.0667)" fill="none" stroke="currentColor" strokeWidth="2.3755" strokeLinecap="round" strokeLinejoin="round">
          {bot}
        </g>
      </g>
    </svg>
  )
}
