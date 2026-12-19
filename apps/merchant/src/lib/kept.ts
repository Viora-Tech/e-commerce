/**
 * Values that outlive a screen but not the app: scans that are not saved yet stay when the member
 * goes back, opens another page or loses the connection. Keyed by what they belong to.
 */
export function kept<T>(empty: T) {
  const values = new Map<string, T>()
  const listeners = new Set<() => void>()
  return {
    get: (id: string): T => values.get(id) ?? empty,
    update(id: string, change: (now: T) => T): void {
      values.set(id, change(values.get(id) ?? empty))
      for (const tell of listeners) tell()
    },
    clear(id: string): void {
      values.delete(id)
      for (const tell of listeners) tell()
    },
    subscribe(tell: () => void): () => void {
      listeners.add(tell)
      return () => {
        listeners.delete(tell)
      }
    },
  }
}

export type Kept<T> = ReturnType<typeof kept<T>>
