/** True inside the Tauri webview; false in a browser or Storybook. */
export function isDesktop(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window
}
