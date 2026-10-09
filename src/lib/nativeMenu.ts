/** Input types that hold editable text, where cut, copy and paste matter. */
const TEXT_INPUTS = new Set(['text', 'search', 'url', 'email', 'password', 'tel', 'number'])

/** Is `target` a text field (or inside one): an input, a textarea, editable content? */
export function isTextField(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false
  if (target.closest('textarea, [contenteditable=""], [contenteditable="true"]')) return true
  const input = target.closest('input')
  return !!input && TEXT_INPUTS.has(input.type)
}

/**
 * The WebView's own right click menu (Back, Reload, Inspect...) means nothing
 * in a desktop app. Keep it only in text fields, for cut, copy and paste. Our
 * own menus (`ContextMenu`) call `preventDefault` themselves first.
 *
 * Dev builds keep it on Shift+right click, for Inspect. Returns a function
 * that puts the native menu back.
 */
export function limitNativeContextMenu(): () => void {
  const onMenu = (e: MouseEvent) => {
    if (e.defaultPrevented || isTextField(e.target)) return
    if (import.meta.env.DEV && e.shiftKey) return
    e.preventDefault()
  }
  window.addEventListener('contextmenu', onMenu)
  return () => window.removeEventListener('contextmenu', onMenu)
}
