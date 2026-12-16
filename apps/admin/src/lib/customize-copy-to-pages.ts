/**
 * SOURCE OF TRUTH: "Copy to another page" (Figma "Editor sidebars · Shopify copy", frame 88).
 * WHAT: puts an independent copy of a section (every id fresh) at the top or the end of other
 * pages of the theme being edited, and takes it off again. / WHY: a page that is not open has no
 * Puck document, so its copy is written straight to that page's draft; Save then commits it with
 * everything else. / WHERE: `copy-to-pages-dialog.tsx`; the editor counts the copies as unsaved
 * (`useCopiedPages`).
 */
import { richtextFromLexical } from '@commerce/blocks/puck'
import {
  instantiateCustomSection,
  isSectionHidden,
  MAX_VISIBLE_SECTIONS,
  type TemplateData,
  type TemplateKind,
  type TemplateSection,
} from '@commerce/core/theme'
import { useSyncExternalStore } from 'react'
import { api } from './api-client'

export type PageRef = { key: TemplateKind; suffix: string }
export type CopyPlace = 'top' | 'end'

/** A page's draft before the copy went in, for Undo. */
export type CopiedPage = { page: PageRef; before: TemplateData }

/** A page with a copy of `block` at its top or end; null when it holds all the sections it may. */
export function withCopy(
  data: TemplateData,
  block: TemplateSection,
  place: CopyPlace,
): TemplateData | null {
  if (data.content.filter((s) => !isSectionHidden(s)).length >= MAX_VISIBLE_SECTIONS) return null
  const copy = richtextFromLexical(instantiateCustomSection(block)) as TemplateSection
  return { ...data, content: place === 'top' ? [copy, ...data.content] : [...data.content, copy] }
}

/** "find-your-match" → "Find your match": an alternate's name as a page's. */
export const pageWords = (suffix: string): string => {
  const words = suffix.replace(/-+/g, ' ').trim()
  return words.charAt(0).toUpperCase() + words.slice(1)
}

let copied = 0
const listeners = new Set<() => void>()
const setCopied = (next: number) => {
  copied = Math.max(0, next)
  for (const l of listeners) l()
}
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Copies on pages that are not open, waiting for Save. */
export const useCopiedPages = (): number =>
  useSyncExternalStore(
    subscribe,
    () => copied,
    () => 0,
  )

/** Save wrote them, or Discard dropped them. */
export const clearCopiedPages = () => setCopied(0)

const writeDraft = (themeId: string, page: PageRef, data: TemplateData) =>
  api.themes.templates.saveDraft({ themeId, template: page.key, suffix: page.suffix, data })

/** Copies `block` to each page's draft; `full` are the pages with no room for another section. */
export async function copyToPages(
  themeId: string,
  block: TemplateSection,
  pages: readonly PageRef[],
  place: CopyPlace,
): Promise<{ done: CopiedPage[]; full: PageRef[] }> {
  const done: CopiedPage[] = []
  const full: PageRef[] = []
  try {
    for (const page of pages) {
      const { data } = await api.themes.templates.get({
        themeId,
        template: page.key,
        suffix: page.suffix,
      })
      const next = withCopy(data, block, place)
      if (!next) {
        full.push(page)
        continue
      }
      await writeDraft(themeId, page, next)
      done.push({ page, before: data })
    }
  } finally {
    // One that failed half-way still leaves drafts Save has to write.
    setCopied(copied + done.length)
  }
  return { done, full }
}

/** Undo: every page's draft as it was before the copies. */
export async function undoCopyToPages(themeId: string, done: readonly CopiedPage[]) {
  for (const { page, before } of done) await writeDraft(themeId, page, before)
  setCopied(copied - done.length)
}
