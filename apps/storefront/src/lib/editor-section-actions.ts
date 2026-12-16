'use server'

import 'server-only'

import { withImportedDefaults } from '@commerce/blocks/imported-defaults'
import { LIQUID_SECTION } from '@commerce/core/theme-import'
import { headers } from 'next/headers'
import type { ReactNode } from 'react'
import { asEditorSection, renderEditorSection } from './editor-section-render'
import { importedTheme } from './liquid-context'
import { readPreview } from './storefront-gate'

/** A template key: `home`, `product.preorder`, `header` … */
const TEMPLATE = /^[a-z_]{1,40}(\.[a-z0-9-]{1,40})?$/

export type EditorSectionResult = { node: ReactNode } | { fallback: true }

/**
 * Customize's canvas: draws one of our own sections from the editor's unsaved block, so a settings
 * edit shows without fetching the whole page (`theme-design:section`). Only for a preview token
 * this store's admin signed (not a shared link); an imported theme's Liquid section, a malformed block, or a section
 * that needs the page around it answers `fallback` and the canvas fetches the page instead.
 */
export async function renderEditorSectionAction(
  token: string,
  template: string,
  section: unknown,
): Promise<EditorSectionResult> {
  if (typeof token !== 'string' || token.length > 200) return { fallback: true }
  if (typeof template !== 'string' || !TEMPLATE.test(template)) return { fallback: true }
  const storeId = (await headers()).get('x-store-id')
  const preview = storeId ? readPreview(storeId, token) : null
  const block = asEditorSection(section)
  const themeId = preview?.shared ? null : preview?.themeId
  if (!storeId || !themeId || !block) return { fallback: true }
  if (block.type === LIQUID_SECTION) return { fallback: true }
  try {
    const shown = (await importedTheme(storeId, themeId)) ? withImportedDefaults(block) : block
    const node = await renderEditorSection(storeId, template, shown)
    return node === undefined ? { fallback: true } : { node }
  } catch {
    return { fallback: true }
  }
}
