import { onBeforeUnmount, ref } from 'vue'
import { FOUND_MARK_MS } from '../engine/effects.ts'

/** How long the result dialogs take to come in (their card, badge and buttons popping in one after another). */
const DIALOG_IN_MS = 1300

/**
 * When a level's result dialog shows. A dialog that opened with the last find would mount, lay out and start its own
 * animations in the very frame the find's circle starts springing open, a stutter on a mid-range phone: it waits for
 * the circle to play out (`FOUND_MARK_MS`). `reveal(then)` opens it so and runs `then` once it has come in, for
 * heavy work that may wait (decoding the next level's pictures); `reset()` (a new attempt) closes it and drops both.
 */
export function useResultReveal() {
  const open = ref(false)
  let timers: number[] = []

  function reset() {
    timers.forEach(clearTimeout)
    timers = []
    open.value = false
  }

  function reveal(then?: () => void) {
    reset()
    timers.push(window.setTimeout(() => (open.value = true), FOUND_MARK_MS))
    if (then) timers.push(window.setTimeout(then, FOUND_MARK_MS + DIALOG_IN_MS))
  }

  onBeforeUnmount(reset)
  return { open, reveal, reset }
}
