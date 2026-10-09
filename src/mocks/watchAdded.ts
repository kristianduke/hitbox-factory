/**
 * For play tests: watches `el` for any node containing `text` being added
 * under it, however briefly. `seen()` stops watching and reports. Catches a
 * one-render flash that a plain query after the fact would miss.
 */
export function watchAdded(el: HTMLElement, text: string) {
  let seen = false
  const check = (records: MutationRecord[]) => {
    if (records.some((r) => [...r.addedNodes].some((n) => n.textContent?.includes(text)))) seen = true
  }
  const observer = new MutationObserver(check)
  observer.observe(el, { childList: true, subtree: true })
  return {
    seen: () => {
      check(observer.takeRecords())
      observer.disconnect()
      return seen
    },
  }
}
