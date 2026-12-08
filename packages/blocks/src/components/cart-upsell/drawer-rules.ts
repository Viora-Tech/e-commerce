/** SOURCE OF TRUTH: what the Cart drawer shows — WHAT: the one rule for whether a section draws (`sectionShown`, `shownSections`) and the per-open pick from the empty cart's automatic pool (`pickShownUpsells`) / WHY: the storefront drawer, the side column and the editor's live preview must agree; a section the merchant switched off (the eye-slash in the editor's list) draws nowhere */
import type { DrawerData, DrawerLook, DrawerSectionKey } from './cart-upsell-types'

/** Whether a section draws: in the merchant's list and switched on. One rule for every section. */
export const sectionShown = (look: Pick<DrawerLook, 'sections'>, key: DrawerSectionKey): boolean =>
  look.sections.some((s) => s.key === key && s.enabled)

/** The sections that draw, in the merchant's order. */
export const shownSections = (look: Pick<DrawerLook, 'sections'>): DrawerSectionKey[] =>
  look.sections.filter((s) => s.enabled).map((s) => s.key)

/**
 * The cards for this open: when the server sent a larger automatic pool (`pickCount`), a fresh
 * random `pickCount` of it (Fisher-Yates), so the empty cart's picks change from open to open;
 * otherwise the cards as sent, in the merchant's order.
 */
export function pickShownUpsells(data: DrawerData, random: () => number = Math.random): DrawerData {
  const count = data.pickCount
  if (!count || data.upsells.length <= count) return data
  const pool = [...data.upsells]
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    const a = pool[i]
    const b = pool[j]
    if (a === undefined || b === undefined) continue
    pool[i] = b
    pool[j] = a
  }
  return { ...data, upsells: pool.slice(0, count), pickCount: undefined }
}
