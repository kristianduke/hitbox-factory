import { createContext, useContext } from 'react'

/**
 * Theme plumbing, shared with hitbox-apps and hitbox-docs down to the
 * vocabulary. The provider lives in ThemeProvider.tsx so this file exports no
 * components.
 *
 * Two states, not three: the control is a switch, and dark is the house.
 */
export type Theme = 'dark' | 'light'

export const THEME_STORAGE_KEY = 'hitbox.theme'

export interface ThemeContextValue {
  theme: Theme
  setTheme: (next: Theme) => void
}

export const ThemeContext = createContext<ThemeContextValue | null>(null)

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext)
  if (!ctx) throw new Error('useTheme must be used inside <ThemeProvider>')
  return ctx
}

/** Anything other than a stored `light` means dark, including nothing stored. */
export function readStoredTheme(): Theme {
  try {
    return localStorage.getItem(THEME_STORAGE_KEY) === 'light' ? 'light' : 'dark'
  } catch {
    return 'dark'
  }
}

/** Must agree with the inline boot script in index.html, or the first paint flashes. */
export function applyTheme(theme: Theme): void {
  document.documentElement.dataset.theme = theme
}
