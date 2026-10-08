import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { applyTheme, readStoredTheme, THEME_STORAGE_KEY, ThemeContext } from './theme'
import type { Theme } from './theme'

export function ThemeProvider({ children }: { children: ReactNode }) {
  // Seeded from storage so the first render agrees with the boot script.
  const [theme, setThemeState] = useState<Theme>(readStoredTheme)

  useEffect(() => {
    applyTheme(theme)
  }, [theme])

  const setTheme = (next: Theme) => {
    setThemeState(next)
    try {
      localStorage.setItem(THEME_STORAGE_KEY, next)
    } catch {
      // Storage being unavailable costs persistence, not function.
    }
  }

  return <ThemeContext.Provider value={{ theme, setTheme }}>{children}</ThemeContext.Provider>
}
