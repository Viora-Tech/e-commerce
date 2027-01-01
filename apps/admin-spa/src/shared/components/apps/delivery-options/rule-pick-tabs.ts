/** SOURCE OF TRUTH: the Product rule dialog's Browse tabs
 * WHAT:  The "Pick products or collections" tabs: Products from the product picker API, each row
 *        with its variants so a product with more than one can be expanded and single variants
 *        ticked (owner, 30 Nov 2026: Skates packs of 20 and 40 keep ₹99, 80 and 160 ship free
 *        under General), and Collections as the discount's Browse dialog lists them.
 * WHY:   A rule's `target.variants` holds the ticked variants of a partly ticked product.
 * WHERE: rule-dialog.tsx's ResourcePickDialog.
 */

import { itemTabs } from '@/components/discounts/pick-sources'
import type { PickItem, PickPage, PickTab } from '@/components/pickers/resource-pick-types'
import type { discountFormContent } from '@/data/discounts'
import { api } from '@/lib/api-client'
import type { Locale } from '@/lib/i18n'
import { formatPaise } from '@/lib/money'

type ValueCopy = (typeof discountFormContent)['value']
type PickRow = Awaited<ReturnType<typeof api.products.pick>>[number]

/** Rows per page; the picker API answers at most 50. */
const PAGE = 30

function productItem(p: PickRow, copy: ValueCopy, locale: Locale): PickItem {
  return {
    id: p.id,
    title: p.title,
    imageUrl: p.imageUrl,
    meta:
      p.pricePaiseMin === null
        ? undefined
        : copy.productMeta(formatPaise(p.pricePaiseMin, locale), p.available),
    variants: p.variants.map((v) => ({
      id: v.id,
      title: v.title,
      meta: v.pricePaise === null ? undefined : formatPaise(v.pricePaise, locale),
    })),
  }
}

/** The rule dialog's Products tab (with variants) and the discount's Collections tab. */
export function ruleTabs(copy: ValueCopy, locale: Locale): PickTab[] {
  return itemTabs(copy, locale).map((tab) =>
    tab.key !== 'products'
      ? tab
      : {
          ...tab,
          load: async ({ page, search }): Promise<PickPage> => {
            const rows = await api.products.pick({
              search: search || undefined,
              limit: PAGE,
              offset: (page - 1) * PAGE,
            })
            const seen = (page - 1) * PAGE + rows.length
            // The picker API gives no total: one more than seen while a full page came back.
            return {
              items: rows.map((p) => productItem(p, copy, locale)),
              total: rows.length === PAGE ? seen + 1 : seen,
            }
          },
        },
  )
}

/**
 * Titles for the picks: a partly ticked product reads "Skates (Speed / 20, Speed / 40)", so the
 * dialog's line and preview say which variants the rule holds.
 */
export function pickedTitles(items: readonly PickItem[], variants: Record<string, string[]>) {
  return items.map((item) => {
    const ticked = variants[item.id]
    if (!ticked) return item.title
    const names = (item.variants ?? []).filter((v) => ticked.includes(v.id)).map((v) => v.title)
    return names.length > 0 ? `${item.title} (${names.join(', ')})` : item.title
  })
}
