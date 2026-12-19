import { IndianRupee } from 'lucide-react-native'
import { Text, View } from 'react-native'
import { productsHi } from '@/data/hi/products'
import { productsCopy } from '@/data/products'
import { fill, useCopy } from '@/lib/copy'
import { count, money } from '@/lib/format'
import {
  type PriceField,
  type PriceProblem,
  type ProductDraft,
  priceText,
  samePrice,
} from '@/lib/product-edit'
import { percentOff, priceRange } from '@/lib/product-words'
import { typedPaise } from '@/lib/rupees'
import type { ProductDetail } from '@/lib/types'
import Figure from './figure'
import IconTile from './icon-tile'
import PriceInput from './price-input'
import StatusChip from './status-chip'
import TrayCard from './tray-card'

type ProductPriceCardProps = {
  product: ProductDetail
  draft: ProductDraft
  problems: PriceProblem[]
  canEdit: boolean
  /** Units sold in 90 days; left out when the role may not read orders, or while it loads. */
  sold?: number
  /** Types one price into every variant of the product. */
  onPrice: (field: PriceField, text: string) => void
}

/** Smallest and largest of the amounts that are set. */
function span(values: (number | null)[]): { min: number | null; max: number | null } {
  const set = values.filter((v): v is number => v !== null)
  return set.length ? { min: Math.min(...set), max: Math.max(...set) } : { min: null, max: null }
}

/**
 * The product page's hero (Figma V2): the selling price, large and typed in place, with MRP, what
 * can be sold, units sold and cost. Variants with different prices show the range here and are
 * edited one by one in the card below.
 */
export default function ProductPriceCard({
  product,
  draft,
  problems,
  canEdit,
  sold,
  onPrice,
}: ProductPriceCardProps) {
  // Hooks
  const copy = useCopy(productsCopy, productsHi)

  // Render logic
  const { page } = copy
  const { variants, status } = product
  const first = variants[0]
  const same = samePrice(variants)
  const typeable = canEdit && same && !!first
  const price = span(variants.map((v) => v.pricePaise))
  const cost = span(variants.map((v) => v.costPaise))
  const priceTyped = first ? priceText(first, 'price', draft) : ''
  const mrpTyped = first ? priceText(first, 'mrp', draft) : ''
  const off = same ? percentOff(typedPaise(priceTyped) ?? null, typedPaise(mrpTyped) ?? null) : null
  const problem = same ? problems[0] : undefined
  // Made from other items: those units are the items' own, so they are not counted twice.
  const available = variants
    .filter((v) => v.components.length === 0)
    .reduce((n, v) => n + (v.onHand ?? 0) - (v.reserved ?? 0), 0)
  const counted = variants.some((v) => v.components.length === 0 && v.trackInventory)

  const strip = (
    <View className="flex-1 flex-row flex-wrap justify-between gap-x-4 gap-y-1">
      {counted ? <Figure value={count(available)} label={page.available} /> : null}
      {sold === undefined ? null : <Figure value={count(sold)} label={page.sold} />}
      {cost.min === null ? null : (
        <Figure value={priceRange(cost.min, cost.max, copy)} label={page.cost} />
      )}
    </View>
  )
  const hasStrip = counted || sold !== undefined || cost.min !== null

  return (
    <TrayCard inset="hero" gapClass="gap-3" edge={page.priceEdge} strip={hasStrip ? strip : null}>
      <View className="flex-row items-center gap-2.5 pt-1">
        <IconTile icon={IndianRupee} tone="raised" />
        <Text className="min-w-0 flex-1 font-body-medium text-body text-muted">
          {page.sellingPrice}
        </Text>
        <StatusChip
          tone={status === 'active' ? 'ok' : 'idle'}
          label={
            status === 'active'
              ? copy.onStore
              : status === 'archived'
                ? copy.archived
                : copy.offStore
          }
        />
      </View>
      {typeable ? (
        <PriceInput
          size="hero"
          label={page.sellingPrice}
          text={priceTyped}
          placeholder="0"
          invalid={problem?.field === 'price'}
          onChange={(text) => onPrice('price', text)}
        />
      ) : (
        <Text
          numberOfLines={1}
          adjustsFontSizeToFit
          className="font-body-semibold text-amount tracking-hero text-ink"
        >
          {priceRange(price.min, price.max, copy)}
        </Text>
      )}
      {same ? (
        <View className="flex-row items-center gap-2.5">
          {typeable ? (
            <>
              <Text className="font-body text-body text-muted">{page.mrp}</Text>
              <View className="w-36">
                <PriceInput
                  label={page.mrp}
                  text={mrpTyped}
                  placeholder={page.mrpPlaceholder}
                  invalid={problem?.field === 'mrp'}
                  onChange={(text) => onPrice('mrp', text)}
                />
              </View>
            </>
          ) : first?.mrpPaise ? (
            <Text className="font-body text-note text-muted">
              {`${page.mrp} ${money(first.mrpPaise)}`}
            </Text>
          ) : null}
          {off ? <StatusChip tone="idle" label={fill(page.off, { n: off })} /> : null}
        </View>
      ) : null}
      {problem ? (
        <Text accessibilityRole="alert" className="font-body-medium text-note text-bad">
          {page.problems[problem.key]}
        </Text>
      ) : typeable && variants.length > 1 ? (
        <Text className="font-body text-note text-muted">
          {fill(page.sameForAll, { n: variants.length })}
        </Text>
      ) : null}
    </TrayCard>
  )
}
