'use client'

/**
 * SOURCE OF TRUTH: fetching the own editor's fields-only section config. WHAT
 * `loadFieldManifest(apps, packs)` reads `/api/own-editor/fields` once per apps + packs (plain
 * JSON, `field-manifest.ts`) and keeps it for the tab, so a page switch does not fetch it again.
 */
import type { ConfigLike } from './config'
import { withSummaries } from './item-summary'

const pending = new Map<string, Promise<ConfigLike>>()

export function loadFieldManifest(
  apps: readonly string[],
  packs: readonly string[],
): Promise<ConfigLike> {
  const query = new URLSearchParams({ apps: apps.join(','), packs: packs.join(',') })
  const key = query.toString()
  let hit = pending.get(key)
  if (!hit) {
    hit = fetch(`/api/own-editor/fields?${key}`, { credentials: 'same-origin' }).then((res) => {
      if (!res.ok) throw new Error(`fields ${res.status}`)
      return (res.json() as Promise<ConfigLike>).then(withSummaries)
    })
    // A failed fetch is tried again next time.
    hit.catch(() => pending.delete(key))
    pending.set(key, hit)
  }
  return hit
}
