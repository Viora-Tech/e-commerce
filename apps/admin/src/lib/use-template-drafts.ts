'use client'

import {
  stripResolved as clean,
  stableTemplateJson,
  type TemplateData,
  type TemplateKey,
  withoutComputed,
} from '@commerce/core/theme'
import { useRef } from 'react'
import { api } from '@/lib/api-client'
import { type CustomizeDoc, splitDoc } from './customize-doc'
import { notifyDraftsWritten } from './draft-writes'
import { changeCount } from './unsaved-changes'

type Ref = { key: TemplateKey; suffix: string }
type Part = { template: TemplateKey; suffix: string; data: TemplateData }

const DEBOUNCE_MS = 600

/** The three rows a Customize document saves to. */
export function partsOf(ref: Ref, doc: CustomizeDoc): Part[] {
  const { header, main, footer } = splitDoc(doc)
  return [
    { template: 'header', suffix: '', data: clean(header) },
    { template: ref.key, suffix: ref.suffix, data: clean(main) },
    { template: 'footer', suffix: '', data: clean(footer) },
  ]
}

/** One copy to compare: what a block works out on load (a stock count, tab labels) never counts. */
const stableJson = (data: TemplateData) => stableTemplateJson(withoutComputed(data))

const keyOf = (p: Part) => `${p.template}.${p.suffix}`

/**
 * Keeps Customize edits as theme drafts: each change is written (debounced) to
 * the rows whose content changed, so a reload keeps unsaved work. Save commits.
 * It also remembers the saved content, so "unsaved" means the page differs from
 * what was saved (an undo back to it is saved again), not that something was edited.
 */
export function useTemplateDrafts(themeId: string, onError: () => void) {
  // A write that fails (no connection) keeps its edit: it counts as waiting, and the next write,
  // Save, or `retry` sends it again.
  // Hooks
  const sent = useRef(new Map<string, string>())
  /** The content Save last committed (or the load found with no draft), per row. */
  const saved = useRef(new Map<string, string>())
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const latest = useRef<Part[] | null>(null)
  /** The page as it is on screen, per row, written or not. */
  const current = useRef(new Map<string, Part>())
  const inflight = useRef<Promise<void>>(Promise.resolve())

  // Helpers
  const write = async (parts: Part[]) => {
    let wrote = false
    for (const part of parts) {
      const json = stableJson(part.data)
      if (sent.current.get(keyOf(part)) === json) continue
      await api.themes.templates.saveDraft({ themeId, ...part })
      sent.current.set(keyOf(part), json)
      wrote = true
    }
    // The store-page canvas fetches the page again now that it shows this edit.
    if (wrote) notifyDraftsWritten()
  }

  /** Writes what is waiting; false when it could not be written (the edit still waits). */
  const flush = async (): Promise<boolean> => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
    const parts = latest.current
    latest.current = null
    let ok = true
    inflight.current = inflight.current
      .then(() => (parts ? write(parts) : undefined))
      .catch(() => {
        ok = false
        // A newer edit made meanwhile already holds this one.
        latest.current ??= parts
        onError()
      })
    await inflight.current
    return ok
  }

  /** The connection is back: write what could not be written without it. */
  const retry = () => {
    if (latest.current) void flush()
  }

  /**
   * Remembers what is stored, so only real edits are written, and what was saved (`savedParts`, the
   * same rows without their drafts; `parts` itself when left out), so "unsaved" compares content.
   */
  const prime = (parts: Part[], savedParts: Part[] = parts) => {
    if (timer.current) clearTimeout(timer.current)
    latest.current = null
    for (const part of parts) {
      const json = stableJson(part.data)
      sent.current.set(keyOf(part), json)
      current.current.set(keyOf(part), part)
    }
    saved.current = new Map(savedParts.map((part) => [keyOf(part), stableJson(part.data)]))
  }

  /** Whether `parts` differ from what is stored (`stored`) and how many changes from what was saved. */
  const compare = (parts: Part[]) => {
    let stored = false
    let unsaved = 0
    for (const p of parts) {
      const json = stableJson(p.data)
      current.current.set(keyOf(p), p)
      if (sent.current.get(keyOf(p)) !== json) stored = true
      unsaved += changeCount(saved.current.get(keyOf(p)), json)
    }
    return { stored, unsaved }
  }

  /** "Keep mine" over someone else's save: every row of this page is written again, as here. */
  const rewrite = () => {
    const rows = [...saved.current.keys()].flatMap((key) => current.current.get(key) ?? [])
    for (const part of rows) sent.current.delete(keyOf(part))
    latest.current = rows
  }

  /** Save committed the drafts: what is stored now is the saved content. */
  const markSaved = () => {
    saved.current = new Map(sent.current)
  }

  const schedule = (parts: Part[]) => {
    latest.current = parts
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => void flush(), DEBOUNCE_MS)
  }

  /** Whether an edit is still waiting to be written (leaving now would lose it). */
  const pending = () => latest.current !== null

  return { schedule, flush, retry, prime, compare, rewrite, markSaved, pending }
}
