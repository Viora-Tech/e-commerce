/**
 * SOURCE OF TRUTH: opening and saving a page in the own editor. WHAT `openOwnPage` runs the same
 * load-time defaults Customize runs today (`customize-doc.ts` `loadedDocs`: section defaults,
 * settings migration, footer menus, item keys) BEFORE `loadParts`, so a first open is never
 * "Unsaved changes"; `draftParts` turns the editor's saved JSON into the three draft rows
 * (`use-template-drafts` `partsOf` shape). Plain logic, no React, no Puck runtime.
 */
import {
  stripResolved,
  type TemplateData,
  type TemplateKey,
  type TemplateKind,
  type TemplateSection,
} from '@commerce/core/theme'
import { createEditor, type Editor, loadParts } from '@commerce/editor-core'
import { type CustomizeDoc, type LoadExtras, loadedDocs, splitDoc } from '../customize-doc'

export type PageRef = { key: TemplateKind; suffix: string }

/** One template row as `api.themes.templates.get` returns it: drafts over saved, and saved. */
export type LoadedRow = { data: TemplateData; saved?: TemplateData | undefined }

export type DraftPart = { template: TemplateKey; suffix: string; data: TemplateData }

/** What `loadedDocs` needs of the section configs (Puck `Config`; only `components` is read). */
type ConfigLike = Parameters<typeof loadedDocs>[1]

/** The three rows a page saves to, from a split document. */
export function draftParts(ref: PageRef, parts: Record<string, TemplateData>): DraftPart[] {
  const row = (data: TemplateData | undefined): TemplateData =>
    stripResolved(data ?? { root: { props: {} }, content: [], zones: {} })
  return [
    { template: 'header', suffix: '', data: row(parts.header) },
    { template: ref.key, suffix: ref.suffix, data: row(parts.main) },
    { template: 'footer', suffix: '', data: row(parts.footer) },
  ]
}

const asParts = (doc: CustomizeDoc) => {
  const { header, main, footer } = splitDoc(doc)
  return { header, main, footer } as Record<string, TemplateData>
}

/**
 * The page as the editor opens it (drafts over saved, defaults filled) and as last saved, plus
 * a fresh editor on it. `header`, `main`, `footer` are its parts, in page order.
 */
export function openOwnPage(
  rows: { header: LoadedRow; main: LoadedRow; footer: LoadedRow },
  config: ConfigLike,
  imported: boolean,
  extras: LoadExtras = {},
): { editor: Editor; parts: Record<string, TemplateData>; saved: Record<string, TemplateData> } {
  const { doc, savedDoc } = loadedDocs(rows, config, imported, extras)
  const parts = asParts(doc)
  const editor = createEditor(loadParts(parts as never))
  return { editor, parts, saved: asParts(savedDoc) }
}

/** The editor's document as `customize-doc`'s shape (for helpers written against it). */
export function asCustomizeDoc(parts: Record<string, TemplateData>): CustomizeDoc {
  const main = parts.main
  return {
    root: { props: (main?.root.props ?? {}) as Record<string, unknown> },
    content: (main?.content ?? []) as TemplateSection[],
    zones: {
      'root:header': (parts.header?.content ?? []) as TemplateSection[],
      'root:footer': (parts.footer?.content ?? []) as TemplateSection[],
    },
  }
}
