/**
 * "The editor's drafts were just written": the real-store-page canvas on our own theme waits for
 * it before it fetches the page again, so the page always shows the edit it was told about.
 * A tiny module-level signal (one editor per tab).
 */
type Listener = () => void

const listeners = new Set<Listener>()

export function notifyDraftsWritten(): void {
  for (const listener of listeners) listener()
}

export function subscribeDraftsWritten(listener: Listener): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
