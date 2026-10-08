import { Moon, Sun } from 'lucide-react'
import { Toggle } from '../components/ui/Toggle'
import { cx } from '../lib/cx'
import { useTheme } from './theme'

/**
 * The light/dark switch: moon · switch · sun. A switch shows its position, so
 * "what is it now" and "what will pressing do" are both answered up front.
 * Identical to the one on hitbox-apps and docs.hitbox.dev.
 */
export function ThemeToggle() {
  const { theme, setTheme } = useTheme()
  const light = theme === 'light'

  return (
    <div className="flex shrink-0 items-center gap-2">
      <Moon
        size={13}
        strokeWidth={1.75}
        aria-hidden="true"
        className={cx('transition-colors', light ? 'text-fg-faint' : 'text-fg')}
      />
      <Toggle
        checked={light}
        onChange={(next) => setTheme(next ? 'light' : 'dark')}
        label="Light mode"
        title={light ? 'Switch to dark mode' : 'Switch to light mode'}
      />
      <Sun
        size={13}
        strokeWidth={1.75}
        aria-hidden="true"
        className={cx('transition-colors', light ? 'text-fg' : 'text-fg-faint')}
      />
    </div>
  )
}
