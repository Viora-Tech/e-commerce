'use client'

import {
  CartDrawerFrame,
  CartDrawerView,
  type DrawerActions,
  type DrawerUpsell,
} from '@commerce/blocks/cart-upsell'
import { type CartDrawerConfig, previewDrawerData } from '@commerce/core/cart-upsell'
import { ToggleGroup, ToggleGroupItem } from '@commerce/ui/shadcn/toggle-group'
import { useState } from 'react'
import { cartUpsellContent } from '@/data/cart-upsell'
import { useCopy } from '@/hooks/use-copy'
import { sampleLines } from './editor-state'

type EditorPreviewProps = {
  config: CartDrawerConfig
  /** Store products: the first fill the sample cart, the rest are upsell candidates. */
  products: DrawerUpsell[]
  /** The merchant's picked upsells, when they picked some. */
  picked: DrawerUpsell[]
}

const DEVICES = ['desktop', 'mobile'] as const
const FILLS = ['filled', 'empty'] as const

/** Nothing in the preview does anything: it is a picture of the drawer. */
const NO_ACTIONS: DrawerActions = {
  onClose: () => undefined,
  onQuantity: () => undefined,
  onSwapVariant: () => undefined,
  onAdd: () => undefined,
  onApplyCode: async () => null,
  onRemoveCode: () => undefined,
}

/**
 * The live preview: the storefront's own drawer component, drawn from the draft with sample
 * store products and priced by the real discount evaluator, on a desktop page or a phone, with
 * items or empty.
 */
export default function EditorPreview({ config, products, picked }: EditorPreviewProps) {
  // Hooks
  const {
    editor: { preview: copy },
  } = useCopy(cartUpsellContent)
  const [device, setDevice] = useState<(typeof DEVICES)[number]>('desktop')
  const [fill, setFill] = useState<(typeof FILLS)[number]>('filled')

  // Event handlers
  const handleDevice = (v: string[]) => {
    const next = v[0]
    if (next === 'desktop' || next === 'mobile') setDevice(next)
  }
  const handleFill = (v: string[]) => {
    const next = v[0]
    if (next === 'filled' || next === 'empty') setFill(next)
  }

  // Render logic
  const lines = fill === 'empty' ? [] : sampleLines(products)
  const candidates = config.upsells.mode === 'manual' ? picked : products.slice(lines.length)
  const data = previewDrawerData(config, lines, candidates)
  const phone = device === 'mobile'

  return (
    <div className="flex min-h-0 flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <ToggleGroup
          variant="segmented"
          aria-label={copy.desktop}
          value={[device]}
          onValueChange={handleDevice}
        >
          {DEVICES.map((d) => (
            <ToggleGroupItem key={d} value={d} className="px-3">
              {copy[d]}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        <ToggleGroup
          variant="segmented"
          aria-label={copy.filled}
          value={[fill]}
          onValueChange={handleFill}
        >
          {FILLS.map((f) => (
            <ToggleGroupItem key={f} value={f} className="px-3">
              {copy[f]}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>
      {products.length === 0 && fill === 'filled' ? (
        <p className="text-caption text-muted-foreground">{copy.noProducts}</p>
      ) : null}
      <div className="flex justify-center rounded-xl border border-line bg-muted p-4">
        <div
          className={
            phone
              ? 'relative h-[44rem] w-[23.5rem] overflow-hidden rounded-[2rem] border-[0.5rem] border-foreground/80 bg-background'
              : 'relative h-[44rem] w-full overflow-hidden rounded-lg bg-background'
          }
        >
          <CartDrawerFrame look={config} visible framed>
            <CartDrawerView look={config} data={data} pending={false} actions={NO_ACTIONS} />
          </CartDrawerFrame>
        </div>
      </div>
    </div>
  )
}
