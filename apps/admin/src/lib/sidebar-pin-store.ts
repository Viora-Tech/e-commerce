/**
 * The sidebar's pins, shared with menus outside it (the app frame's "…", the Apps list rows) so
 * "Pin to sidebar" there moves the same row the sidebar's own pin button moves (owner, 1 Dec
 * 2026, Shopify's "Pin to your navigation"). The sidebar publishes what is pinned and how to
 * toggle a key (`useSidebarPins` saves it); readers subscribe. Null until the sidebar mounts.
 */
export type SidebarPinState = {
  /** Row keys pinned now (`/apps/<id>` for an app), the defaults while nothing was saved. */
  pinned: ReadonlySet<string>
  toggle: (key: string) => void
}

let state: SidebarPinState | null = null
const listeners = new Set<() => void>()

export function publishSidebarPins(next: SidebarPinState | null): void {
  state = next
  for (const listener of listeners) listener()
}

export function readSidebarPins(): SidebarPinState | null {
  return state
}

export function subscribeSidebarPins(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
