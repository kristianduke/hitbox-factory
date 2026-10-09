import { useState } from 'react'

export type CardDensity = 'compact' | 'detailed'

export const CARD_DENSITY_KEY = 'hitbox-factory.card-density'

/** Compact unless Detailed was picked. */
function loadDensity(): CardDensity {
  try {
    return localStorage.getItem(CARD_DENSITY_KEY) === 'detailed' ? 'detailed' : 'compact'
  } catch {
    return 'compact'
  }
}

/** How much a board card shows: kept on this machine, across restarts, for every project. */
export function useCardDensity() {
  const [density, setDensity] = useState<CardDensity>(loadDensity)
  function pick(next: CardDensity) {
    try {
      localStorage.setItem(CARD_DENSITY_KEY, next)
    } catch {
      // a convenience; fine without it
    }
    setDensity(next)
  }
  return [density, pick] as const
}
