/**
 * Sections Customize's canvas redrew on their own (our own themes, `theme-design:section`): the
 * newest render per section id, kept until the page itself is fetched again. `DesignSectionSlot`
 * shows it in place of the server's copy. A tiny module store (one canvas per page), read with
 * `useSyncExternalStore`. Browser only.
 *
 * Every request takes a number from one counter (`nextSeq`), so an answer that comes back after a
 * newer one for the same section is dropped, and a page refetch started after a request does not
 * hide that request's newer render (`refreshSeq`).
 */
import type { ReactNode } from 'react'

export type SectionOverride = { node: ReactNode; seq: number }

const overrides = new Map<string, SectionOverride>()
const listeners = new Set<() => void>()
let seq = 0
let refreshSeq = 0

/** A number for the next request: larger than every earlier one. */
export function nextSeq(): number {
  seq += 1
  return seq
}

/** The page is being fetched again: renders requested before now are older than what comes. */
export function markRefresh(): void {
  refreshSeq = seq
}

/** The counter's value when the page was last fetched again. */
export function lastRefreshSeq(): number {
  return refreshSeq
}

/** Shows `node` for the section, unless a newer render is already there. */
export function setSectionOverride(id: string, node: ReactNode, at: number): void {
  const current = overrides.get(id)
  if (current && current.seq > at) return
  overrides.set(id, { node, seq: at })
  for (const listener of listeners) listener()
}

/** Drops the section's render (only if it is still the one asked for at `at`): the server copy shows again. */
export function clearSectionOverride(id: string, at: number): void {
  if (overrides.get(id)?.seq !== at) return
  overrides.delete(id)
  for (const listener of listeners) listener()
}

export function readSectionOverride(id: string): SectionOverride | undefined {
  return overrides.get(id)
}

export function subscribeSectionOverrides(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
