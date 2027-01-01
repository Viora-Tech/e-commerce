'use client'

import type { CatalogSummary, DomainView, MarketShippingCoverage, MarketView } from '@commerce/core'
import { permissions } from '@commerce/core/permissions'
import { Earth, ExternalLink, History, Trash2 } from '@commerce/ui/icons'
import { useState } from 'react'
import { toast } from 'sonner'
import ActionMenu from '@/components/layout/action-menu'
import ConfirmDialog from '@/components/layout/confirm-dialog'
import PageBody from '@/components/layout/page-body'
import SaveBar from '@/components/layout/save-bar'
import { marketsContent } from '@/data/markets'
import { useCopy, useLocale } from '@/hooks/use-copy'
import { usePermissions } from '@/hooks/use-permissions'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import { INTL_LOCALE } from '@/lib/i18n'
import { useRouter } from '@/lib/navigation'
import { routes } from '@/lib/routes'
import MarketActivityDialog from './market-activity-dialog'
import MarketBadge from './market-badge'
import MarketDialog, { type MarketPart } from './market-dialog'
import MarketHierarchyCard from './market-hierarchy-card'
import MarketMoreSettingsCard from './market-more-settings-card'
import MarketNameCard from './market-name-card'
import { marketSettings } from './market-settings'
import MarketSettingsSections from './market-settings-sections'
import MarketShippingCard from './market-shipping-card'
import MarketsDetailColumns from './markets-detail-columns'
import MarketsTopBar from './markets-top-bar'

type MarketPageProps = {
  market: MarketView
  /** Every market of the store, for the dialog's taken countries and addresses. */
  markets: MarketView[]
  domains: DomainView[]
  /** The catalog this market sells from (Markets › Catalogs); null sells every product. */
  catalog: CatalogSummary | null
  /** Every catalog, for the Catalogs ⊕ menu. */
  catalogs?: CatalogSummary[] | undefined
  /** Which of its countries checkout can charge shipping to; null when it could not be read. */
  coverage: MarketShippingCoverage | null
}

/**
 * One market's page, laid out as Shopify's: the slim top bar (‹, Markets, More actions), the
 * name with solid Region and status badges; a Name card (name, Active / Draft, Includes with
 * flags); Customized and Inherited settings in Shopify's order (Shipping among them), each
 * opening its part of the market dialog or the page that owns it; and a narrow side column with
 * the market hierarchy, the parent market and "More settings for …" (Customer privacy, Policies),
 * where the shipping warning sits too. Name and status save from the save bar.
 */
export default function MarketPage({
  market,
  markets,
  domains,
  catalog,
  catalogs = [],
  coverage,
}: MarketPageProps) {
  // Hooks
  const copy = useCopy(marketsContent)
  const locale = useLocale()
  const router = useRouter()
  const { hasPermission } = usePermissions()
  const [part, setPart] = useState<MarketPart | null>(null)
  const [name, setName] = useState(market.name)
  const [enabled, setEnabled] = useState(market.enabled)
  const [saving, setSaving] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [activity, setActivity] = useState(false)

  // Event handlers
  const handleDiscard = () => {
    setName(market.name)
    setEnabled(market.enabled)
  }
  const handleSave = async () => {
    if (!name.trim()) return
    setSaving(true)
    try {
      if (name.trim() !== market.name) {
        await api.markets.update({ id: market.id, name: name.trim() })
      }
      if (enabled !== market.enabled) {
        await api.markets.setEnabled({ id: market.id, enabled })
      }
      toast.success(copy.page.saved)
      router.refresh()
    } catch (err) {
      toast.error(errorText(err, copy.toasts.failed))
    } finally {
      setSaving(false)
    }
  }
  const handleSaved = () => {
    setPart(null)
    router.refresh()
  }
  // Catalogs ⊕ › Use <catalog>: adds this market to that catalog (a market sells from one).
  const handleUseCatalog = async (catalogId: string) => {
    const picked = catalogs.find((c) => c.id === catalogId)
    if (!picked) return
    try {
      await api.catalogs.update({
        id: picked.id,
        marketIds: [...picked.markets.map((m) => m.id), market.id],
      })
      toast.success(copy.page.menu.catalogSet(picked.name))
      router.refresh()
    } catch (err) {
      toast.error(errorText(err, copy.toasts.failed))
    }
  }
  const handleDelete = async () => {
    try {
      const { outcome } = await api.markets.delete({ id: market.id })
      toast.success(outcome === 'deleted' ? copy.toasts.deleted : copy.toasts.disabled)
      router.push(routes.markets.list())
    } catch (err) {
      toast.error(errorText(err, copy.toasts.failed))
      throw err
    }
  }

  // Render logic
  const p = copy.page
  const canManage = hasPermission(permissions.SETTINGS_MANAGE)
  const primaryHost = domains.find((d) => d.isPrimary)?.hostname ?? ''
  const address = market.subfolder
    ? `${primaryHost}/${market.subfolder}`
    : (market.hostname ?? primaryHost)
  const dirty = name.trim() !== market.name || enabled !== market.enabled
  const countries = market.isPrimary && market.countries.length === 0 ? ['IN'] : market.countries
  const regions = new Intl.DisplayNames([INTL_LOCALE[locale]], { type: 'region' })
  const settings = marketSettings({
    market,
    primary: markets.find((m) => m.isPrimary) ?? market,
    catalog,
    primaryHost,
    copy,
    onOpen: canManage ? setPart : null,
    coverage,
    regionName: (code) => regions.of(code) ?? code,
    catalogs,
    onUseCatalog: canManage ? handleUseCatalog : null,
  })

  return (
    <PageBody>
      <SaveBar
        open={dirty && canManage}
        message={p.unsaved}
        saveLabel={p.save}
        discardLabel={p.discard}
        saving={saving}
        onSave={handleSave}
        onDiscard={handleDiscard}
      />
      <MarketsTopBar
        section={{ label: copy.title, href: routes.markets.list(), icon: Earth }}
        back={routes.markets.list()}
        actions={
          <ActionMenu
            label={p.moreActions}
            trigger="button"
            variant="outline"
            items={[
              {
                label: p.viewActivity,
                icon: History,
                onSelect: () => setActivity(true),
                hidden: !hasPermission(permissions.ACTIVITY_READ),
              },
              {
                label: p.viewStore,
                icon: ExternalLink,
                href: `https://${address}`,
                newTab: true,
                hidden: !address,
              },
              {
                label: p.deleteMarket,
                icon: Trash2,
                destructive: true,
                hidden: market.isPrimary || !canManage,
                onSelect: () => setDeleting(true),
              },
            ]}
          />
        }
      />
      <MarketsDetailColumns
        title={market.name}
        badges={
          <>
            <MarketBadge>{p.region}</MarketBadge>
            {market.isPrimary ? <MarketBadge>{copy.primary}</MarketBadge> : null}
            <MarketBadge tone={market.enabled ? 'success' : 'neutral'}>
              {market.enabled ? copy.list.active : copy.list.draft}
            </MarketBadge>
          </>
        }
        main={
          <>
            <MarketNameCard
              name={name}
              onNameChange={setName}
              nameError={name.trim() ? undefined : copy.dialog.nameMissing}
              enabled={enabled}
              onEnabledChange={setEnabled}
              statusLocked={market.isPrimary}
              readOnly={!canManage}
              countries={countries}
              onEditCountries={market.isPrimary ? undefined : () => setPart('countries')}
            />
            <MarketSettingsSections settings={settings} />
          </>
        }
        side={
          <>
            <MarketHierarchyCard name={market.name} saved />
            <MarketMoreSettingsCard name={market.name} />
            {coverage && coverage.uncovered.length > 0 ? (
              <MarketShippingCard name={market.name} coverage={coverage} />
            ) : null}
          </>
        }
      />
      {part ? (
        <MarketDialog
          market={market}
          part={part}
          title={part === 'countries' ? p.conditions : undefined}
          markets={markets}
          domains={domains}
          onClose={() => setPart(null)}
          onSaved={handleSaved}
        />
      ) : null}
      <MarketActivityDialog marketId={market.id} open={activity} onOpenChange={setActivity} />
      <ConfirmDialog
        open={deleting}
        onOpenChange={setDeleting}
        title={copy.confirmDelete.title(market.name)}
        body={copy.confirmDelete.body}
        confirmLabel={copy.confirmDelete.confirm}
        tone="destructive"
        onConfirm={handleDelete}
      />
    </PageBody>
  )
}
