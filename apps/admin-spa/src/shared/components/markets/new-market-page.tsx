'use client'

import type { CatalogSummary, DomainView, MarketView } from '@commerce/core'
import {
  BadgePercent,
  Coins,
  Earth,
  Layers,
  LinkIcon,
  ShoppingCart,
  Store,
  Truck,
} from '@commerce/ui/icons'
import { useState } from 'react'
import { toast } from 'sonner'
import PageBody from '@/components/layout/page-body'
import SaveBar from '@/components/layout/save-bar'
import type { StoreDefaults } from '@/components/markets/store-defaults'
import { marketsContent } from '@/data/markets'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import { useRouter } from '@/lib/navigation'
import { routes } from '@/lib/routes'
import MarketBadge from './market-badge'
import { formOf, formProblems, type MarketForm, marketInput, withCountries } from './market-form'
import MarketHierarchyCard from './market-hierarchy-card'
import MarketNameCard from './market-name-card'
import { adjustmentText } from './market-overrides'
import type { MarketSetting } from './market-setting-row'
import { currencyText, languagesText } from './market-settings'
import MarketSettingsSections from './market-settings-sections'
import MarketsDetailColumns from './markets-detail-columns'
import MarketsTopBar from './markets-top-bar'
import NewMarketPartDialog, { type NewMarketPart } from './new-market-part-dialog'

type NewMarketPageProps = {
  /** Every market of the store: countries already taken, addresses in use, the defaults. */
  markets: MarketView[]
  domains: DomainView[]
  catalogs: CatalogSummary[]
  /** The store defaults the Markets loader reads; this page shows the plain Shopify wording. */
  defaults?: StoreDefaults
  /** A suggested market from the list: its country and name filled in (`?country=US&name=…`). */
  start?: { country: string; name: string } | undefined
}

/** The row each dialog part belongs to, for the dialog's title. */
const PART_ROW: Record<NewMarketPart, string> = {
  prices: 'currency',
  catalog: 'catalogs',
  domain: 'domain',
  languages: 'domain',
  address: 'domain',
  countries: '',
}

/** A new market starts from the primary market: the store's currency and languages. */
function startingForm(primary: MarketView | undefined): MarketForm {
  const blank = formOf(null)
  return {
    ...blank,
    currency: primary?.currency ?? 'INR',
    locale: primary?.locale ?? blank.locale,
    locales: primary?.locales ?? blank.locales,
  }
}

/**
 * Markets › New market, as Shopify's: the slim "‹ Markets" bar and the "Unsaved changes" bar
 * (Discard, Save); "New market" with its solid status badge; a Name card (name, Active / Draft,
 * Includes with "Add condition" opening Market conditions); Customized and Inherited rows in
 * Shopify's order (Currency, Catalogs, Discounts, Domain / language, Shipping, Online Store,
 * Checkout and accounts), a plus opening its part in a dialog; and "Save to show market
 * hierarchy" in the side column. The save bar shows once anything is filled in; nothing is saved
 * until Save.
 */
export default function NewMarketPage({ markets, domains, catalogs, start }: NewMarketPageProps) {
  // Hooks
  const copy = useCopy(marketsContent)
  const router = useRouter()
  const [form, setForm] = useState<MarketForm>(() => {
    const blank = startingForm(markets.find((m) => m.isPrimary))
    const taken = markets.some((m) => start && m.countries.includes(start.country))
    return start && !taken
      ? withCountries({ ...blank, name: start.name }, [start.country], markets)
      : blank
  })
  const [enabled, setEnabled] = useState(true)
  const [catalogId, setCatalogId] = useState<string | null>(null)
  const [part, setPart] = useState<NewMarketPart | null>(null)
  const [tried, setTried] = useState(false)
  const [busy, setBusy] = useState(false)

  // Helpers
  const problemsOf = (missing: boolean) => formProblems(form, markets, false, copy.dialog, missing)

  // Event handlers
  const handleApply = (next: MarketForm, nextCatalog: string | null) => {
    setForm(next)
    setCatalogId(nextCatalog)
    setPart(null)
  }
  const handleCreate = async () => {
    setTried(true)
    if (Object.keys(problemsOf(true)).length > 0) return
    setBusy(true)
    try {
      const created = await api.markets.create(marketInput(form))
      if (!enabled) await api.markets.setEnabled({ id: created.id, enabled: false })
      const catalog = catalogs.find((c) => c.id === catalogId)
      if (catalog) {
        try {
          await api.catalogs.update({
            id: catalog.id,
            marketIds: [...catalog.markets.map((m) => m.id), created.id],
          })
        } catch {
          toast.error(copy.newPage.catalogFailed)
        }
      }
      toast.success(copy.toasts.added(form.name.trim()))
      router.push(routes.markets.detail(created.id))
    } catch (err) {
      toast.error(errorText(err, copy.toasts.failed))
      setBusy(false)
    }
  }

  // Render logic
  const n = copy.newPage
  const p = copy.page
  const d = copy.dialog
  const shown = problemsOf(tried)
  const primary = markets.find((m) => m.isPrimary)
  const storeCurrency = primary?.currency ?? 'INR'
  const primaryHost = domains.find((dm) => dm.isPrimary)?.hostname ?? ''
  const baseLanguages = primary ? languagesText(primary, copy) : copy.languages.en
  const catalog = catalogs.find((c) => c.id === catalogId) ?? null
  const address =
    form.access === 'subfolder'
      ? `${primaryHost}/${form.subfolder.trim() || '…'}`
      : form.access === 'domain'
        ? (domains.find((dm) => dm.id === form.domainId)?.hostname ?? d.reach.domainPick)
        : d.reach.choice
  const adjustment = Number(form.adjustment.trim() || '0')
  const pricesChanged =
    form.currency !== storeCurrency ||
    adjustment !== 0 ||
    form.rounding !== 'none' ||
    form.rate.trim() !== ''
  // Shopify shows its save bar once anything is filled in or changed.
  const dirty =
    form.name.trim() !== '' ||
    form.countries.length > 0 ||
    catalogId !== null ||
    !enabled ||
    pricesChanged ||
    form.access !== 'subfolder' ||
    languagesText(form, copy) !== baseLanguages
  const settings: MarketSetting[] = [
    {
      key: 'currency',
      icon: Coins,
      label: p.rows.currency,
      value: copy.hub.prices(
        currencyText(form.currency, copy),
        adjustment === 0 ? '' : copy.hub.adjustment(adjustmentText(Math.round(adjustment * 100))),
        form.rounding === 'none' ? '' : (d.pricing.roundings[form.rounding] ?? ''),
      ),
      customized: pricesChanged,
      onOpen: () => setPart('prices'),
      note: shown.adjustment ?? shown.rate,
      noteTone: 'error',
    },
    {
      key: 'catalogs',
      icon: Layers,
      label: p.rows.catalogs,
      value: catalog ? catalog.name : p.catalogAll,
      customized: catalog !== null,
      onOpen: catalogs.length > 0 ? () => setPart('catalog') : undefined,
    },
    {
      key: 'discounts',
      icon: BadgePercent,
      label: p.rows.discounts,
      value: p.discountsAll,
      customized: false,
    },
    {
      key: 'domain',
      icon: LinkIcon,
      label: p.rows.domain,
      value: `${address} · ${languagesText(form, copy)}`,
      customized: form.access !== 'subfolder' || languagesText(form, copy) !== baseLanguages,
      onOpen: () => setPart('domain'),
      note: shown.subfolder ?? shown.domain ?? shown.languages,
      noteTone: 'error',
    },
    {
      key: 'shipping',
      icon: Truck,
      label: p.shipping,
      value: p.shippingUnknown,
      customized: false,
    },
    {
      key: 'onlineStore',
      icon: Store,
      label: p.rows.onlineStore,
      value: p.onlineStore,
      customized: false,
    },
    {
      key: 'checkout',
      icon: ShoppingCart,
      label: p.rows.checkout,
      value: p.checkout,
      customized: false,
    },
  ]

  return (
    <PageBody>
      <SaveBar
        open={dirty}
        message={p.unsaved}
        saveLabel={p.save}
        discardLabel={p.discard}
        saving={busy}
        onSave={handleCreate}
        onDiscard={() => router.push(routes.markets.list())}
      />
      <MarketsTopBar
        section={{ label: copy.title, href: routes.markets.list(), icon: Earth }}
        back={routes.markets.list()}
      />
      <MarketsDetailColumns
        title={n.title}
        badges={
          <MarketBadge tone={enabled ? 'success' : 'neutral'}>
            {enabled ? copy.list.active : copy.list.draft}
          </MarketBadge>
        }
        main={
          <>
            <MarketNameCard
              name={form.name}
              onNameChange={(name) => setForm((f) => ({ ...f, name }))}
              nameError={shown.name}
              enabled={enabled}
              onEnabledChange={setEnabled}
              statusLocked={false}
              readOnly={false}
              countries={form.countries}
              onEditCountries={() => setPart('countries')}
              countriesError={shown.countries}
            />
            <MarketSettingsSections settings={settings} />
          </>
        }
        side={<MarketHierarchyCard name={form.name} saved={false} />}
      />
      {part ? (
        <NewMarketPartDialog
          part={part}
          form={form}
          catalogId={catalogId}
          markets={markets}
          domains={domains}
          catalogs={catalogs}
          storeCurrency={storeCurrency}
          title={
            part === 'countries'
              ? p.conditions
              : n.change(settings.find((s) => s.key === PART_ROW[part])?.label ?? n.title)
          }
          onApply={handleApply}
          onClose={() => setPart(null)}
        />
      ) : null}
    </PageBody>
  )
}
