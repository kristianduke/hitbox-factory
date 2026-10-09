/**
 * For play tests: a mouse drag, as pointer events dnd-kit's pointer sensor
 * hears the same as a real hand. `pickUp` presses on the middle of `el`;
 * `moveTo` glides to a point in viewport pixels, a frame per step; `drop`
 * lets go where the pointer is. Check the board between them to see what a
 * person would see mid-drag.
 */
export function pickUp(el: HTMLElement) {
  const r = el.getBoundingClientRect()
  let at = { x: r.left + r.width / 2, y: r.top + r.height / 2 }
  fire(el, 'pointerdown', at)
  return {
    async moveTo(x: number, y: number, steps = 12) {
      const from = at
      for (let i = 1; i <= steps; i++) {
        at = { x: from.x + ((x - from.x) * i) / steps, y: from.y + ((y - from.y) * i) / steps }
        fire(document, 'pointermove', at)
        await frame()
      }
      // A beat to settle, as a hand would before letting go.
      await frame()
      await frame()
    },
    async drop() {
      fire(document, 'pointerup', at)
      await frame()
    },
  }
}

/** Picks `el` up, carries it to (x, y) and drops it there. */
export async function dragTo(el: HTMLElement, x: number, y: number) {
  const hand = pickUp(el)
  await hand.moveTo(x, y)
  await hand.drop()
}

function fire(target: EventTarget, type: string, at: { x: number; y: number }) {
  target.dispatchEvent(
    new PointerEvent(type, {
      bubbles: true,
      cancelable: true,
      isPrimary: true,
      pointerId: 1,
      button: 0,
      buttons: type === 'pointerup' ? 0 : 1,
      clientX: at.x,
      clientY: at.y,
    }),
  )
}

const frame = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)))
