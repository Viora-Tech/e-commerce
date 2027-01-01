'use client'

import type { CatalogView } from '@commerce/core'
import { Field, FieldGroup, FieldLabel } from '@commerce/ui/shadcn/field'
import { Switch } from '@commerce/ui/shadcn/switch'
import type { ReactNode } from 'react'
import MarketsSection from '@/components/markets/markets-section'
import PickedField from '@/components/pickers/picked-field'
import { catalogsContent } from '@/data/catalogs'
import { useCopy } from '@/hooks/use-copy'
import { catalogTab, loadCatalogPicked } from './catalog-pick-sources'

type CatalogScope = CatalogView['scope']

type CatalogProductsCardProps = {
  scope: CatalogScope
  productIds: string[]
  collectionIds: string[]
  disabled: boolean
  /** Export and Import, after the switch on the heading (a saved catalog). */
  actions?: ReactNode
  /** The products table under the pickers (a saved catalog). */
  children?: ReactNode
  onChange: (patch: {
    scope?: CatalogScope
    productIds?: string[]
    collectionIds?: string[]
  }) => void
}

/**
 * What the catalog sells, as Shopify's Products section: the heading with "Automatically include
 * new products" and Export / Import on its right; with the switch off, the products and
 * collections chosen here; then the products table.
 */
export default function CatalogProductsCard({
  scope,
  productIds,
  collectionIds,
  disabled,
  actions,
  children,
  onChange,
}: CatalogProductsCardProps) {
  // Hooks
  const { form: copy } = useCopy(catalogsContent)

  return (
    <MarketsSection
      title={copy.products}
      card={false}
      action={
        <div className="flex items-center gap-2">
          <label
            htmlFor="catalog-auto-include"
            className="inline-flex items-center gap-2 text-body text-ink-strong"
          >
            <Switch
              id="catalog-auto-include"
              checked={scope === 'all'}
              disabled={disabled}
              onCheckedChange={(on) => onChange({ scope: on ? 'all' : 'chosen' })}
            />
            {copy.autoInclude}
          </label>
          {actions}
        </div>
      }
    >
      <div className="flex flex-col gap-4">
        {scope === 'chosen' ? (
          <FieldGroup className="rounded-xl border bg-card p-4 shadow-xs">
            <Field>
              <FieldLabel>{copy.productsLabel}</FieldLabel>
              <PickedField
                kind="products"
                ids={productIds}
                tabs={[catalogTab('products', copy)]}
                title={copy.pickProducts}
                search={copy.searchProducts}
                labels={copy}
                loadPicked={(_, ids) => loadCatalogPicked('products', ids, copy)}
                onChange={(next) => onChange({ productIds: next.ids })}
              />
            </Field>
            <Field>
              <FieldLabel>{copy.collectionsLabel}</FieldLabel>
              <PickedField
                kind="collections"
                ids={collectionIds}
                tabs={[catalogTab('collections', copy)]}
                title={copy.pickCollections}
                search={copy.searchCollections}
                labels={copy}
                loadPicked={(_, ids) => loadCatalogPicked('collections', ids, copy)}
                onChange={(next) => onChange({ collectionIds: next.ids })}
              />
            </Field>
          </FieldGroup>
        ) : null}
        {children}
      </div>
    </MarketsSection>
  )
}
