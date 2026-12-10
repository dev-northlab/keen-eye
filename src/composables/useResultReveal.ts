import { onBeforeUnmount, ref } from 'vue'

/** How long the last find's circle pops before the result dialog's shade comes over it. */
const LAST_FIND_MS = 250

/** How long the result dialogs take to come in (their card, badge and buttons popping in one after another). */
const DIALOG_IN_MS = 1300

/**
 * When a level's result dialog shows: a beat after the last find (`LAST_FIND_MS`), so that its circle is seen popping;
 * the circle plays on the compositor (`engine/effects.ts`), so the dialog's mount does not stall it. `reveal(then)` opens it so and runs `then` once it has come in, for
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
    timers.push(window.setTimeout(() => (open.value = true), LAST_FIND_MS))
    if (then) timers.push(window.setTimeout(then, LAST_FIND_MS + DIALOG_IN_MS))
  }

  onBeforeUnmount(reset)
  return { open, reveal, reset }
}
