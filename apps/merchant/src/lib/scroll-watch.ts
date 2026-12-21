/** Where something is on a scrolling page, in dp from the top of its content. */
export type Span = { top: number; height: number }

/** Whether a box is inside the part of the page on screen, or less than `ahead` away from it. */
export function within(box: Span, view: Span, ahead: number): boolean {
  if (view.height <= 0) return false
  return box.top < view.top + view.height + ahead && box.top + box.height > view.top - ahead
}

/**
 * What part of a page is on screen, for cards that wait until someone comes near them. It is not
 * state, so scrolling draws nothing again. Nothing is in view until `release`: the first cards of
 * the page load before the ones below them ask for anything.
 */
export function scrollWatch() {
  let view: Span = { top: 0, height: 0 }
  let released = false
  const listeners = new Set<() => void>()
  const tell = () => {
    for (const look of listeners) look()
  }
  return {
    sees: (box: Span, ahead: number): boolean => released && within(box, view, ahead),
    move(next: Span): void {
      view = next
      if (released) tell()
    },
    release(): void {
      if (released) return
      released = true
      tell()
    },
    subscribe(look: () => void): () => void {
      listeners.add(look)
      return () => {
        listeners.delete(look)
      }
    },
  }
}

export type ScrollWatch = ReturnType<typeof scrollWatch>
