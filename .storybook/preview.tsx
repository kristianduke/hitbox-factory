import type { Decorator, Preview } from '@storybook/react-vite'
import { useGlobals } from 'storybook/preview-api'
import { applyTheme, ThemeContext } from '../src/theme/theme'
import type { Theme } from '../src/theme/theme'
import '../src/index.css'

/**
 * Storybook owns the theme here rather than ThemeProvider (which reads and
 * writes localStorage). The toolbar and any in-story ThemeToggle share one
 * source of truth: the `theme` global.
 */
const withTheme: Decorator = (Story, context) => {
  const [, updateGlobals] = useGlobals()
  const theme: Theme = context.globals.theme === 'light' ? 'light' : 'dark'

  // An idempotent attribute write, so it's safe to do during render.
  applyTheme(theme)

  return (
    <ThemeContext.Provider value={{ theme, setTheme: (next) => updateGlobals({ theme: next }) }}>
      <Story />
    </ThemeContext.Provider>
  )
}

const preview: Preview = {
  decorators: [withTheme],

  globalTypes: {
    theme: {
      description: 'Colour theme',
      toolbar: {
        title: 'Theme',
        icon: 'mirror',
        items: [
          { value: 'dark', title: 'Dark', icon: 'moon' },
          { value: 'light', title: 'Light', icon: 'sun' },
        ],
        dynamicTitle: true,
      },
    },
  },

  initialGlobals: {
    theme: 'dark',
  },

  parameters: {
    // The canvas is painted by the theme tokens, not Storybook's backgrounds addon.
    backgrounds: { disable: true },
    layout: 'centered',
    controls: {
      matchers: {
        color: /(background|color)$/i,
        date: /Date$/i,
      },
    },

    a11y: {
      // 'todo' - show a11y violations in the test UI only
      // 'error' - fail CI on a11y violations
      // 'off' - skip a11y checks entirely
      test: 'todo',
    },
  },
}

export default preview
