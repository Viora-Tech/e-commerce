'use client'

import type { CatalogSummary, CatalogView, MarketView } from '@commerce/core'
import { permissions } from '@commerce/core/permissions'
import { Layers, Trash2 } from '@commerce/ui/icons'
import { Field, FieldGroup, FieldLabel } from '@commerce/ui/shadcn/field'
import { Input } from '@commerce/ui/shadcn/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@commerce/ui/shadcn/select'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { toast } from 'sonner'
import SaveErrorAlert from '@/components/approvals/save-error-alert'
import ActionMenu from '@/components/layout/action-menu'
import ConfirmDialog from '@/components/layout/confirm-dialog'
import PageBody from '@/components/layout/page-body'
import SaveBar from '@/components/layout/save-bar'
import MarketBadge from '@/components/markets/market-badge'
import MarketsTopBar from '@/components/markets/markets-top-bar'
import { catalogsContent } from '@/data/catalogs'
import { useCopy } from '@/hooks/use-copy'
import { usePermissions } from '@/hooks/use-permissions'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import { routes } from '@/lib/routes'
import CatalogCsvActions from './catalog-csv-actions'
import {
  adjustmentBp,
  amountMinor,
  type CatalogFormState,
  compareAtMinor,
  emptyCatalog,
  fromCatalog,
} from './catalog-form-state'
import CatalogMarketsCard from './catalog-markets-card'
import CatalogPriceTableCard from './catalog-price-table-card'
import CatalogPricesCard from './catalog-prices-card'
import CatalogProductsCard from './catalog-products-card'

type CatalogFormProps = {
  /** The catalog being edited; null creates one. */
  catalog: CatalogView | null
  markets: MarketView[]
  catalogs: CatalogSummary[]
  /** New catalog only: the market it starts on (from a market page's Catalogs ⊕). */
  startMarketId?: string | undefined
}

const initialForm = (c: CatalogView | null): CatalogFormState =>
  c ? fromCatalog(c) : emptyCatalog()

/**
 * What the picked markets mean for prices: a rupee market locks them (its checkout charges the
 * products' own prices), and fixed prices are typed in the first market abroad's currency.
 */
function pricingOf(markets: MarketView[], marketIds: string[]) {
  const picked = markets.filter((m) => marketIds.includes(m.id))
  return {
    rupeeLocked: picked.some((m) => m.currency === 'INR'),
    currency: picked.find((m) => m.currency !== 'INR')?.currency ?? null,
  }
}

/**
 * Create or edit a catalog as a full page, laid out as Shopify's: the slim "‹ Catalogs" bar (More
 * actions on a saved catalog), the title with its solid status badge, a card with the title,
 * status and markets, then the Pricing and Products sections in one centred 60rem column.
 */
export default function CatalogForm({
  catalog,
  markets,
  catalogs,
  startMarketId,
}: CatalogFormProps) {
  // Hooks
  const copy = useCopy(catalogsContent)
  const router = useRouter()
  const { hasPermission } = usePermissions()
  // A new catalog started from a market page has that market picked (and so is unsaved).
  const [form, setForm] = useState<CatalogFormState>(() =>
    !catalog && startMarketId
      ? { ...initialForm(null), marketIds: [startMarketId] }
      : initialForm(catalog),
  )
  const [saved, setSaved] = useState(() => JSON.stringify(initialForm(catalog)))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [deleting, setDeleting] = useState(false)

  // Helpers
  const patch = (p: Partial<CatalogFormState>) => setForm((f) => ({ ...f, ...p }))

  // Event handlers
  const handleSave = async () => {
    if (!form.name.trim()) {
      setError(copy.toasts.nameNeeded)
      return
    }
    const { rupeeLocked, currency } = pricingOf(markets, form.marketIds)
    const bp = adjustmentBp(form)
    const prices =
      currency && !rupeeLocked
        ? form.prices.map((p) => ({
            variantId: p.variantId,
            currency,
            amountMinor: amountMinor(p.amount, currency),
            compareAtMinor: compareAtMinor(p.compareAt, currency),
          }))
        : []
    if (
      bp === null ||
      prices.some((p) => p.amountMinor === null || Number.isNaN(p.compareAtMinor))
    ) {
      setError(copy.toasts.badAmount)
      return
    }
    if (prices.some((p) => p.compareAtMinor !== null && p.compareAtMinor <= (p.amountMinor ?? 0))) {
      setError(copy.toasts.compareAtLow)
      return
    }
    setBusy(true)
    setError(null)
    const input = {
      name: form.name,
      status: form.status,
      scope: form.scope,
      priceAdjustmentBp: rupeeLocked ? 0 : bp,
      includeCompareAt: rupeeLocked ? true : form.includeCompareAt,
      productIds: form.productIds,
      collectionIds: form.collectionIds,
      marketIds: form.marketIds,
      prices: prices.map((p) => ({ ...p, amountMinor: p.amountMinor as number })),
    }
    try {
      if (!catalog) {
        const created = await api.catalogs.create(input)
        setSaved(JSON.stringify(form))
        toast.success(copy.toasts.created)
        router.replace(routes.catalogs.detail(created.id))
        return
      }
      const fresh = await api.catalogs.update({ ...input, id: catalog.id })
      const next = fromCatalog(fresh)
      setForm(next)
      setSaved(JSON.stringify(next))
      toast.success(copy.toasts.saved)
      router.refresh()
    } catch (err) {
      setError(errorText(err, copy.toasts.failed))
    } finally {
      setBusy(false)
    }
  }

  /** Include / exclude saved from the product table: the form and its saved copy take it. */
  const handleCatalog = (fresh: CatalogView) => {
    const members = {
      scope: fresh.scope,
      productIds: fresh.productIds,
      collectionIds: fresh.collectionIds,
    }
    setForm((f) => ({ ...f, ...members }))
    setSaved((s) => JSON.stringify({ ...(JSON.parse(s) as CatalogFormState), ...members }))
    router.refresh()
  }

  const handleDiscard = () => {
    setForm(JSON.parse(saved) as CatalogFormState)
    setError(null)
  }

  const handleDelete = async () => {
    if (!catalog) return
    try {
      await api.catalogs.delete({ id: catalog.id })
      toast.success(copy.toasts.deleted)
      router.push(routes.catalogs.list())
    } catch (err) {
      toast.error(errorText(err, copy.toasts.failed))
      throw err
    }
  }

  // Render logic
  const f = copy.form
  const canManage = hasPermission(permissions.SETTINGS_MANAGE)
  const dirty = JSON.stringify(form) !== saved
  const { rupeeLocked, currency } = pricingOf(markets, form.marketIds)
  const savedForm = JSON.parse(saved) as CatalogFormState
  const membershipLocked =
    form.scope !== savedForm.scope ||
    JSON.stringify([form.productIds, form.collectionIds]) !==
      JSON.stringify([savedForm.productIds, savedForm.collectionIds])

  return (
    <PageBody>
      <SaveBar
        open={dirty && canManage}
        message={f.unsaved}
        saveLabel={f.save}
        discardLabel={f.discard}
        onSave={handleSave}
        onDiscard={handleDiscard}
        saving={busy}
      />
      <MarketsTopBar
        section={{ label: copy.title, href: routes.catalogs.list(), icon: Layers }}
        back={routes.catalogs.list()}
        actions={
          catalog && canManage ? (
            <ActionMenu
              label={f.actions}
              trigger="button"
              variant="outline"
              items={[
                {
                  label: f.delete,
                  icon: Trash2,
                  destructive: true,
                  onSelect: () => setDeleting(true),
                },
              ]}
            />
          ) : null
        }
      />
      <div className="mx-auto flex w-full max-w-[60rem] flex-col gap-6">
        <div className="flex min-w-0 items-center gap-3">
          <h1 className="min-w-0 truncate text-page-title text-ink-strong">
            {catalog ? catalog.name : f.newTitle}
          </h1>
          {catalog ? (
            <MarketBadge tone={catalog.status === 'active' ? 'success' : 'neutral'}>
              {copy.statuses[catalog.status]}
            </MarketBadge>
          ) : null}
        </div>
        {error ? <SaveErrorAlert title={copy.toasts.failed} message={error} /> : null}

        {/* Shopify's top card: the title with its status beside it, then the markets row. */}
        <FieldGroup className="gap-4 rounded-xl border bg-card p-4 shadow-xs">
          <Field>
            <FieldLabel htmlFor="catalog-name">{f.name}</FieldLabel>
            <div className="flex gap-2">
              <Input
                id="catalog-name"
                className="min-w-0 flex-1"
                value={form.name}
                maxLength={80}
                placeholder={f.namePlaceholder}
                disabled={!canManage}
                onChange={(e) => patch({ name: e.target.value })}
              />
              <Select
                value={form.status}
                disabled={!canManage}
                onValueChange={(v) =>
                  v !== null && patch({ status: v === 'draft' ? 'draft' : 'active' })
                }
              >
                <SelectTrigger
                  id="catalog-status"
                  aria-label={f.status}
                  title={f.statusHelp}
                  className="w-32"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="active">{copy.statuses.active}</SelectItem>
                  <SelectItem value="draft">{copy.statuses.draft}</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </Field>
          <CatalogMarketsCard
            catalogId={catalog?.id ?? null}
            markets={markets}
            catalogs={catalogs}
            marketIds={form.marketIds}
            disabled={!canManage}
            onChange={(marketIds) => patch({ marketIds })}
          />
        </FieldGroup>

        <CatalogPricesCard
          form={form}
          currency={currency}
          rupeeLocked={rupeeLocked}
          disabled={!canManage}
          onChange={patch}
        />

        <CatalogProductsCard
          scope={form.scope}
          productIds={form.productIds}
          collectionIds={form.collectionIds}
          disabled={!canManage}
          onChange={patch}
          actions={
            catalog ? (
              <CatalogCsvActions
                catalogId={catalog.id}
                catalogName={catalog.name}
                currency={rupeeLocked ? null : currency}
                prices={form.prices}
                disabled={!canManage}
                onImported={(prices) => patch({ prices })}
              />
            ) : null
          }
        >
          {catalog ? (
            <CatalogPriceTableCard
              catalogId={catalog.id}
              adjustmentBp={rupeeLocked ? 0 : adjustmentBp(form)}
              includeCompareAt={rupeeLocked || form.includeCompareAt}
              currency={rupeeLocked ? null : currency}
              prices={form.prices}
              disabled={!canManage}
              membershipLocked={membershipLocked}
              onPrices={(prices) => patch({ prices })}
              onCatalog={handleCatalog}
            />
          ) : (
            <p className="rounded-xl border bg-card px-3 py-3 text-body text-muted-foreground shadow-xs">
              {f.tableAfterSave}
            </p>
          )}
        </CatalogProductsCard>
      </div>

      <ConfirmDialog
        open={deleting}
        onOpenChange={setDeleting}
        title={copy.confirmDelete.title(catalog?.name ?? '')}
        body={copy.confirmDelete.body}
        confirmLabel={copy.confirmDelete.confirm}
        tone="destructive"
        onConfirm={handleDelete}
      />
    </PageBody>
  )
}
