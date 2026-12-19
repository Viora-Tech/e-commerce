import { Fragment } from 'react'
import { Text, View } from 'react-native'
import { productsHi } from '@/data/hi/products'
import { productsCopy } from '@/data/products'
import { useCopy } from '@/lib/copy'
import { money } from '@/lib/format'
import {
  type PriceField,
  type PriceProblem,
  type ProductDraft,
  priceText,
} from '@/lib/product-edit'
import { variantLabel } from '@/lib/product-words'
import type { ProductDetail } from '@/lib/types'
import Divider from './divider'
import Eyebrow from './eyebrow'
import PriceInput from './price-input'
import TrayCard from './tray-card'

type ProductVariantPricesCardProps = {
  product: ProductDetail
  draft: ProductDraft
  problems: PriceProblem[]
  canEdit: boolean
  onPrice: (variantId: string, field: PriceField, text: string) => void
}

const FIELDS: PriceField[] = ['price', 'mrp']

/** Selling price and MRP of each variant, shown when they do not all cost the same. */
export default function ProductVariantPricesCard({
  product,
  draft,
  problems,
  canEdit,
  onPrice,
}: ProductVariantPricesCardProps) {
  // Hooks
  const { page, noPrice } = useCopy(productsCopy, productsHi)

  // Render logic
  const names = { price: page.sellingPrice, mrp: page.mrp }

  return (
    <TrayCard gapClass="gap-3.5">
      <Eyebrow>{page.priceByVariant}</Eyebrow>
      {product.variants.map((v, i) => {
        const name = variantLabel(v.title) ?? product.title
        const problem = problems.find((p) => p.variantId === v.id)
        return (
          <Fragment key={v.id}>
            {i > 0 ? <Divider /> : null}
            <View className="gap-2">
              <View className="flex-row items-center gap-3">
                <Text
                  numberOfLines={1}
                  className="min-w-0 flex-1 font-body-medium text-row text-ink"
                >
                  {name}
                </Text>
                {canEdit ? null : (
                  <Text className="font-body-semibold text-row text-ink">
                    {v.pricePaise === null ? noPrice : money(v.pricePaise)}
                  </Text>
                )}
              </View>
              {canEdit ? (
                <View className="flex-row gap-2.5">
                  {FIELDS.map((field) => (
                    <View key={field} className="flex-1 gap-1">
                      <Text className="font-body text-small text-muted">{names[field]}</Text>
                      <PriceInput
                        label={`${name}, ${names[field]}`}
                        text={priceText(v, field, draft)}
                        placeholder={field === 'mrp' ? page.mrpPlaceholder : '0'}
                        invalid={problem?.field === field}
                        onChange={(text) => onPrice(v.id, field, text)}
                      />
                    </View>
                  ))}
                </View>
              ) : null}
              {problem ? (
                <Text accessibilityRole="alert" className="font-body-medium text-note text-bad">
                  {page.problems[problem.key]}
                </Text>
              ) : null}
            </View>
          </Fragment>
        )
      })}
    </TrayCard>
  )
}
