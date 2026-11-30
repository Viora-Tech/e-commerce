'use client'

import type { CatalogSummary, DomainView, MarketShippingCoverage, MarketView } from '@commerce/core'
import { permissions } from '@commerce/core/permissions'
import { ExternalLink, Trash2 } from '@commerce/ui/icons'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { toast } from 'sonner'
import ActionMenu from '@/components/layout/action-menu'
import ConfirmDialog from '@/components/layout/confirm-dialog'
import PageBody from '@/components/layout/page-body'
import PageColumns from '@/components/layout/page-columns'
import PageHeader from '@/components/layout/page-header'
import SaveBar from '@/components/layout/save-bar'
import StatusChip from '@/components/layout/status-chip'
import { marketsContent } from '@/data/markets'
import { useCopy } from '@/hooks/use-copy'
import { usePermissions } from '@/hooks/use-permissions'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import { routes } from '@/lib/routes'
import MarketDialog, { type MarketPart } from './market-dialog'
import MarketHierarchyCard from './market-hierarchy-card'
import MarketMoreSettingsCard from './market-more-settings-card'
import MarketNameCard from './market-name-card'
import { marketSettings } from './market-settings'
import MarketSettingsSections from './market-settings-sections'
import MarketShippingCard from './market-shipping-card'

type MarketPageProps = {
  market: MarketView
  /** Every market of the store, for the dialog's taken countries and addresses. */
  markets: MarketView[]
  domains: DomainView[]
  /** The catalog this market sells from (Markets › Catalogs); null sells every product. */
  catalog: CatalogSummary | null
  /** Which of its countries checkout can charge shipping to; null when it could not be read. */
  coverage: MarketShippingCoverage | null
}

/**
 * One market's page, laid out as Shopify's: the name with its Region and status badges and More
 * actions; a Name card (name, Active / Draft, Includes with flags); Customized and Inherited
 * settings in Shopify's order, each opening its part of the market dialog or the page that owns
 * it; and a side column with the market hierarchy, the parent market and "More settings for …"
 * (Shipping, Customer privacy, Policies), where the shipping warning sits too. Name and status
 * save from the save bar.
 */
export default function MarketPage({
  market,
  markets,
  domains,
  catalog,
  coverage,
}: MarketPageProps) {
  // Hooks
  const copy = useCopy(marketsContent)
  const router = useRouter()
  const { hasPermission } = usePermissions()
  const [part, setPart] = useState<MarketPart | null>(null)
  const [name, setName] = useState(market.name)
  const [enabled, setEnabled] = useState(market.enabled)
  const [saving, setSaving] = useState(false)
  const [deleting, setDeleting] = useState(false)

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
  const settings = marketSettings({
    market,
    primary: markets.find((m) => m.isPrimary) ?? market,
    catalog,
    primaryHost,
    copy,
    onOpen: canManage ? setPart : null,
  })

  return (
    <PageBody width="detail">
      <SaveBar
        open={dirty && canManage}
        message={p.unsaved}
        saveLabel={p.save}
        discardLabel={p.discard}
        saving={saving}
        onSave={handleSave}
        onDiscard={handleDiscard}
      />
      <PageHeader
        title={market.name}
        back={{ label: copy.hub.back, href: routes.markets.list() }}
        size="sm"
        badges={
          <>
            <StatusChip>{p.region}</StatusChip>
            {market.isPrimary ? <StatusChip>{copy.primary}</StatusChip> : null}
            <StatusChip tone={market.enabled ? 'success' : 'neutral'}>
              {market.enabled ? copy.list.active : copy.list.draft}
            </StatusChip>
          </>
        }
        actions={
          <ActionMenu
            label={p.moreActions}
            trigger="button"
            variant="outline"
            items={[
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
      <PageColumns
        main={
          <div className="flex flex-col gap-6">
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
          </div>
        }
        side={
          <div className="flex flex-col gap-6">
            <MarketHierarchyCard name={market.name} saved />
            <MarketMoreSettingsCard name={market.name} countries={countries} coverage={coverage} />
            {coverage && coverage.uncovered.length > 0 ? (
              <MarketShippingCard name={market.name} coverage={coverage} />
            ) : null}
          </div>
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
