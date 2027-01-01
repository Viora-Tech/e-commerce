import { GROUP_SECTIONS, SINGLE_SECTIONS, type TemplateSection } from '@commerce/core/theme'
import { LIQUID_SECTION } from '@commerce/core/theme-import'
import type { PuckAction } from '@puckeditor/core'
import { type CustomizeDoc, MAIN_ZONE } from './customize-doc'
import { groupForZone, type InsertTarget } from './customize-insert'
import { fitsInZone, insertCopyActions, zoneItems } from './customize-slots'

/** Why a copied block cannot go somewhere: one per page (or not for that group), or too deep. */
type PasteRefusal = 'single' | 'deep'

/** Right after the selection, or at the end of the template with nothing selected. */
export function pasteTarget(
  doc: CustomizeDoc,
  selector: { index: number; zone?: string | undefined } | null,
): InsertTarget {
  if (!selector) return { zone: MAIN_ZONE, index: zoneItems(doc, MAIN_ZONE).length }
  return { zone: selector.zone ?? MAIN_ZONE, index: selector.index + 1 }
}

/** Null when the copied block may go at `zone`. */
export function pasteRefusal(
  doc: CustomizeDoc,
  zone: string,
  block: TemplateSection,
): PasteRefusal | null {
  const group = groupForZone(zone)
  // An imported theme's own sections go in its groups as well as its templates.
  const allowed = group
    ? GROUP_SECTIONS[group].includes(block.type) || block.type === LIQUID_SECTION
    : !SINGLE_SECTIONS.has(block.type)
  if (!allowed) return 'single'
  return fitsInZone(doc, zone, block) ? null : 'deep'
}

/** The Puck actions that paste a copy of `block` at `target` and select it. */
export function pasteActions(
  doc: CustomizeDoc,
  target: InsertTarget,
  block: TemplateSection,
): PuckAction[] {
  return insertCopyActions(target, block, zoneItems(doc, target.zone).length)
}
