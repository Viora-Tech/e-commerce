'use client'

import {
  type CartAddon,
  type CartDrawerConfig,
  MAX_ADDONS,
  newTierId,
} from '@commerce/core/cart-upsell'
import { Button } from '@commerce/ui/shadcn/button'
import { cartUpsellExtrasContent } from '@/data/cart-upsell-extras'
import { useCopy } from '@/hooks/use-copy'
import AddonEditor from './addon-editor'
import type { ConfigPatch } from './editor-state'

type PanelAddonsProps = {
  config: CartDrawerConfig
  onChange: (patch: ConfigPatch) => void
}

/** Extras shoppers may tick (never ticked for them): up to three, each a product of the store. */
export default function PanelAddons({ config, onChange }: PanelAddonsProps) {
  // Hooks
  const { addons: copy } = useCopy(cartUpsellExtrasContent)

  // Event handlers
  const handleAddons = (addons: CartAddon[]) =>
    onChange((c) => ({ ...c, addons: addons.slice(0, MAX_ADDONS) }))

  const handleAdd = () =>
    handleAddons([
      ...config.addons,
      {
        id: newTierId(),
        kind: 'protection',
        productId: '',
        variantId: '',
        ...copy.defaults.protection,
      },
    ])

  // Render logic
  return (
    <div className="flex flex-col gap-4">
      <p className="rounded-md bg-muted px-3 py-2 text-caption text-muted-foreground">
        {copy.intro}
      </p>
      {config.addons.map((a) => (
        <AddonEditor
          key={a.id}
          addon={a}
          onChange={(next) => handleAddons(config.addons.map((x) => (x.id === a.id ? next : x)))}
          onRemove={() => handleAddons(config.addons.filter((x) => x.id !== a.id))}
        />
      ))}
      {config.addons.length < MAX_ADDONS ? (
        <Button variant="outline" onClick={handleAdd}>
          {copy.add}
        </Button>
      ) : null}
      <p className="text-caption text-muted-foreground">{copy.max}</p>
    </div>
  )
}
