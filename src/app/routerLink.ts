import { useHref, useLinkClickHandler } from 'react-router'

/**
 * `href` and `onClick` for an anchor that navigates through the router, so a
 * plain `<a>` (or `AppBarLink`) works under HashRouter and Storybook's
 * MemoryRouter alike. Spread onto the anchor.
 */
export function useRouterLink(to: string) {
  return { href: useHref(to), onClick: useLinkClickHandler<HTMLAnchorElement>(to) }
}
