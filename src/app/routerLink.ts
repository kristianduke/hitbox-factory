import { useHref, useLinkClickHandler } from 'react-router'

/**
 * `href` and `onClick` for an anchor that navigates through the router, so a
 * plain `<a>` (or `AppBarLink`) works under the app's hash router and Storybook's
 * memory router alike. Spread onto the anchor.
 */
export function useRouterLink(to: string) {
  return { href: useHref(to), onClick: useLinkClickHandler<HTMLAnchorElement>(to) }
}
