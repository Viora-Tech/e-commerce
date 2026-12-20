import 'server-only'
import { createBlocksConfig } from '@commerce/blocks/puck'
import { defaultTemplate, loadTemplate, type ThemeBundle } from '@commerce/core'
import { headers } from 'next/headers'
import { cache } from 'react'
import data from '@/lib/page-styles/data'
import { liquidLayoutForPath } from '../checkout-path'
import { enabledEmbeds } from '../enabled-embeds'
import { importedTheme } from '../liquid-context'
import { liveThemeId } from '../live-theme-id'
import { storeRead } from '../store-cache'
import { inStore } from '../store-context'
import { previewRequest, requestThemeSettings } from '../store-layout'
import type { Sheet } from './address'
import { SECTION_FILES_ATTR } from './link'
import { ClassIndex, reachedThemeText } from './markup-words'
import { liquidIn, needsSectionFiles, typesIn } from './sections'

/**
 * What the page being drawn needs from the stylesheet (`PageStyles`): the store layout around it,
 * its own route, every section and block in its template, header and footer, the apps' embeds that
 * are on, and for an imported Shopify theme the classes its theme files name.
 */

export type PageUnit = `template:${string}` | `page:${string}`

type RequestSheetInput = {
  page: PageUnit
  /** The page's sections as drawn (`renderTemplate`). */
  content?: unknown[] | undefined
  /** HTML an imported theme's sections drew on this page. */
  markup?: string[] | undefined
  /** The page draws our own sections' looks by itself (the list of collections). */
  sectionFiles?: boolean | undefined
}

const numbers = new Map(Object.keys(data?.units ?? {}).map((name, i) => [name, i]))
const index = new ClassIndex(data?.classes ?? [])

/** Every type's starting settings; the loaders are never called. */
let defaults: Record<string, { defaultProps?: Record<string, unknown> }> | null = null
function defaultsOf(type: string): Record<string, unknown> | undefined {
  defaults ??= createBlocksConfig(async () => []).components as unknown as NonNullable<
    typeof defaults
  >
  return defaults[type]?.defaultProps
}

/** The header and footer groups of the theme this request draws, as saved. */
const chromeOf = cache(async (storeId: string) => {
  const preview = await previewRequest(storeId)
  const themeId = preview?.themeId ?? (await liveThemeId(storeId))
  const groups = await Promise.all(
    (['header', 'footer'] as const).map(async (key) => {
      if (!themeId) return defaultTemplate(key).content
      const saved = preview
        ? await inStore(storeId, (tx) => loadTemplate(tx, themeId, key, '', { withDraft: true }))
        : await storeRead(storeId, `template|${themeId}|${key}|`, (tx) =>
            loadTemplate(tx, themeId, key, '', { withDraft: false }),
          )
      return saved.data.content
    }),
  )
  const pathname = (await headers()).get('x-pathname') ?? '/'
  const imported = themeId ? await importedTheme(storeId, themeId) : null
  return {
    content: groups.flat() as unknown[],
    /** The theme's own shell is around the page (never on checkout). */
    bundle: liquidLayoutForPath(imported, pathname)?.bundle ?? null,
  }
})

/** Found classes by theme version and section names: reading the files takes about 15 ms. */
const named = new WeakMap<ThemeBundle, Map<string, number[]>>()
const MAX_KEPT = 200

function themeClasses(bundle: ThemeBundle, names: Set<string>): number[] {
  const kept = named.get(bundle) ?? new Map<string, number[]>()
  named.set(bundle, kept)
  const key = [...names].sort().join('|')
  const known = kept.get(key)
  if (known) return known
  if (kept.size >= MAX_KEPT) kept.clear()
  const found = [
    ...index.inSource(`${reachedThemeText(bundle, names)}\n${JSON.stringify(bundle.settings)}`),
  ]
  kept.set(key, found)
  return found
}

/** The classes these units bring, with the ones every page keeps. */
function classesOf(units: number[]): Set<number> {
  const names = Object.keys(data?.units ?? {})
  return new Set([
    ...(data?.always ?? []),
    ...units.flatMap((u) => data?.units[names[u] ?? ''] ?? []),
  ])
}

const typeOf = (item: unknown) => String((item as { type?: unknown }).type)

/**
 * Marks `<main>` when the pages of this request have the section files whatever they show. Read by
 * the error screen, which draws in the browser when a page failed (`ErrorStyles`).
 */
export async function sectionFilesAttr(storeId: string): Promise<Record<string, string>> {
  const chrome = await chromeOf(storeId)
  const has = chrome.bundle === null || needsSectionFiles(chrome.content.map(typeOf))
  return has ? { [SECTION_FILES_ATTR]: '' } : {}
}

/** A section's unit: its own, or its app's (`loyalty/PricePoints`). */
function unitOf(type: string): string {
  const app = type.includes('/') ? type.slice(0, type.indexOf('/')) : null
  if (!app || numbers.has(`type:${type}`)) return `type:${type}`
  return numbers.has(`app:${app}`) ? `app:${app}` : 'app:*'
}

/** The sheet this request's page was given, for what is drawn after it. */
const drawn = cache((): { sheet: Sheet | null } => ({ sheet: null }))
export const drawnSheet = () => drawn().sheet

/** What the page's stylesheet holds. */
export async function requestSheet(input: RequestSheetInput): Promise<Sheet> {
  const sheet = await chooseSheet(input)
  // Next also prepares the not-found page on every request; it never stands in for the real one.
  if (input.page !== 'template:not_found') drawn().sheet = sheet
  return sheet
}

async function chooseSheet(input: RequestSheetInput): Promise<Sheet> {
  const { page, content = [], markup = [] } = input
  const all = await headers()
  const storeId = all.get('x-store-id')
  if (!storeId) return { whole: true, sections: true }
  const [chrome, preview] = await Promise.all([chromeOf(storeId), previewRequest(storeId)])
  const shown = [...chrome.content, ...content]
  const sections =
    input.sectionFiles === true || chrome.bundle === null || needsSectionFiles(shown.map(typeOf))
  // The theme editor adds sections to the page as it stands, and an old version of a theme is
  // not what `chromeOf` read.
  const editing =
    preview !== null &&
    (preview.inFrame || all.get('x-theme-design-mode') === '1' || all.has('x-theme-version'))
  if (editing) return { whole: true, sections }

  const { theme } = await requestThemeSettings(storeId)
  const embeds = await enabledEmbeds(storeId, theme.appEmbeds)
  const names = new Set<string>(['shell', page])
  for (const type of typesIn(shown, defaultsOf)) names.add(unitOf(type))
  for (const { embed } of embeds) names.add(unitOf(embed.type))
  const units: number[] = []
  for (const name of names) {
    const unit = numbers.get(name)
    // Something this build did not read: every rule, never a missing one.
    if (unit === undefined) return { whole: true, sections }
    units.push(unit)
  }

  const extra = new Set<number>()
  if (chrome.bundle) {
    const { names: files, settings } = liquidIn(shown)
    for (const i of themeClasses(chrome.bundle, files)) extra.add(i)
    for (const i of index.inSource(settings)) extra.add(i)
    for (const html of markup) index.inHtml(html, extra)
  }
  // Only what the units do not bring already, to keep the address short.
  const known = classesOf(units)
  return { units, extra: [...extra].filter((i) => !known.has(i)), sections }
}

/** Whether finished markup has a class the page's sheet leaves out (a section that came late). */
export function leavesOut(sheet: Sheet, html: string): boolean {
  if ('whole' in sheet) return false
  const known = classesOf(sheet.units)
  for (const i of sheet.extra) known.add(i)
  for (const i of index.inHtml(html)) if (!known.has(i)) return true
  return false
}
