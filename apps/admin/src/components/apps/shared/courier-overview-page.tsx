'use client'

/**
 * SOURCE OF TRUTH KEYWORDS: CourierOverviewPage
 * WHAT:  a courier app's Overview (`/apps/<courier>`, Figma 928:11256 "Delhivery · Overview"):
 *        wallet, booked today, in transit and RTO this month; the newest shipments; Active/Off,
 *        pickup locations, the connection and the courier bill. This courier's figures only.
 * WHY:   Delhivery is the baseline; RapidShyp and Shipway looked different (owner, 23 Dec 2026).
 *        One page, each courier gives its own words and Connection rows.
 * WHERE: components/apps/{delhivery,rapidshyp,shipway}/overview-page.tsx.
 */

import { PlugConnect } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { type ReactNode, useEffect, useState } from 'react'
import CourierActiveCard from '@/components/couriers/courier-active-card'
import EmptyState from '@/components/layout/empty-state'
import Link from '@/components/layout/link'
import PageColumns from '@/components/layout/page-columns'
import PageHeader from '@/components/layout/page-header'
import { useFormat } from '@/hooks/use-copy'
import { useLoad } from '@/hooks/use-load'
import { api } from '@/lib/api-client'
import { routes } from '@/lib/routes'
import { useStorageScope } from '@/lib/storage-scope'
import CourierBillCard from './courier-bill-card'
import CourierConnectionCard, { type CourierConnectionRow } from './courier-connection-card'
import type { CourierOverviewCopy } from './courier-overview-copy'
import CourierOverviewTile from './courier-overview-tile'
import CourierPickupLocationsCard from './courier-pickup-locations-card'
import CourierRecentShipmentsCard from './courier-recent-shipments-card'
import CourierWalletTile from './courier-wallet-tile'
import { type FieldValues, loadProviderSettings, readTestedFlag } from './provider-settings'

type Activity = Awaited<ReturnType<typeof api.shipments.courierOverview>>
type Wallet = Awaited<ReturnType<typeof api.shipments.wallets>>[number]
/** The connection as the Connect page saved it; `saved` null when unreadable. */
type Account = { connected: boolean; saved: FieldValues | null }

type CourierOverviewPageProps = {
  /** The courier id ("delhivery"). */
  provider: string
  /** Already translated (`useCopy`). Without `pickup`, no Pickup locations card. */
  copy: CourierOverviewCopy
  /** The Connection card's rows from the saved fields (null: unreadable) and the tested flag. */
  connectionRows: (saved: FieldValues | null, tested: boolean) => CourierConnectionRow[]
  /** Cards under Connection, before the courier bill (Shipway's insurance and webhook address). */
  sideExtra?: ReactNode
}

/** The four tiles as one joined strip, like `StatStrip` (the wallet tile keeps its buttons). */
const STRIP =
  'grid grid-cols-1 gap-px overflow-hidden rounded-lg border border-border bg-border shadow-[var(--shadow-card)] sm:grid-cols-2 xl:grid-cols-4'

/** Settings › Shipping needs `settings.read`; a member without it still sees the rest. */
async function loadAccount(provider: string): Promise<Account> {
  try {
    const r = await loadProviderSettings('shipping')
    return {
      connected: r.settings.enabled.includes(provider),
      saved: r.settings.providers[provider] ?? {},
    }
  } catch {
    return { connected: true, saved: null }
  }
}

export default function CourierOverviewPage({
  provider,
  copy,
  connectionRows,
  sideExtra,
}: CourierOverviewPageProps) {
  // Hooks
  const format = useFormat()
  const storageScope = useStorageScope()
  const [account, setAccount] = useState<Account | null>(null)
  const [activity, setActivity] = useState<Activity | null>(null)
  /** The figures did not load: dashes, not bars that never fill. */
  const [activityFailed, setActivityFailed] = useState(false)
  const [wallet, setWallet] = useState<Wallet | null>(null)
  const [walletLoading, setWalletLoading] = useState(true)
  const recent = useLoad(
    async () => (await api.shipments.list({ provider, page: 1, perPage: 4 })).items,
  )
  const hasPickups = Boolean(copy.pickup)
  const places = useLoad(async () =>
    hasPickups ? api.shipments.courierPickupPlaces({ provider }) : [],
  )
  const [tested, setTested] = useState(false)
  const [walletKey, setWalletKey] = useState(0)
  useEffect(() => {
    let live = true
    loadAccount(provider).then((a) => live && setAccount(a))
    api.shipments
      .courierOverview({ provider })
      .then((a) => live && setActivity(a))
      .catch(() => live && setActivityFailed(true))
    setTested(readTestedFlag(storageScope, provider))
    return () => {
      live = false
    }
  }, [storageScope, provider])
  // The wallet again after the balance is typed in.
  useEffect(() => {
    if (walletKey < 0) return
    let live = true
    api.shipments
      .wallets()
      .then((w) => live && setWallet(w.find((x) => x.provider === provider) ?? null))
      .catch(() => live && setWallet(null))
      .finally(() => live && setWalletLoading(false))
    return () => {
      live = false
    }
  }, [walletKey, provider])

  // Early returns
  if (account && !account.connected) {
    return (
      <div className="flex flex-col gap-4">
        <PageHeader title={copy.title} subtitle={copy.subtitle} />
        <EmptyState
          variant="page"
          icon={PlugConnect}
          body={copy.notConnected}
          action={
            <Button render={<Link href={routes.apps.connect(provider)} />} nativeButton={false}>
              <PlugConnect aria-hidden="true" />
              {copy.connectCta}
            </Button>
          }
        />
      </div>
    )
  }

  // Render logic
  const t = copy.tiles
  const a = activity
  /* Before the figures: `null` draws the loading bar; after a failed read, a dash. */
  const dash = activityFailed ? '—' : null
  const rtoPercent =
    a && a.bookedThisMonth > 0
      ? `${format.number(Math.round((a.rtoThisMonth / a.bookedThisMonth) * 1000) / 10)}%`
      : null

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={copy.title} subtitle={copy.subtitle} />
      <div className={STRIP}>
        <CourierWalletTile
          provider={provider}
          copy={copy}
          wallet={wallet}
          loading={walletLoading}
          onSaved={() => setWalletKey((k) => k + 1)}
        />
        <CourierOverviewTile
          label={t.bookedToday}
          value={a ? format.number(a.bookedToday) : dash}
          note={
            a
              ? a.bookedToday > 0
                ? t.charged(format.moneyWhole(a.chargedTodayPaise))
                : t.noneToday
              : null
          }
        />
        <CourierOverviewTile
          label={t.inTransit}
          value={a ? format.number(a.moving) : dash}
          note={a ? (a.delayed > 0 ? t.delayed(a.delayed) : t.noneDelayed) : null}
        />
        <CourierOverviewTile
          label={t.rto}
          value={a ? format.number(a.rtoThisMonth) : dash}
          note={a ? (rtoPercent ? t.rtoOf(rtoPercent, a.bookedThisMonth) : t.noneThisMonth) : null}
        />
      </div>
      <PageColumns
        main={
          <CourierRecentShipmentsCard
            provider={provider}
            copy={copy.recent}
            items={recent.data}
            failed={recent.failed !== false}
            onRetry={recent.retry}
          />
        }
        side={
          <>
            <CourierActiveCard providerId={provider} />
            {copy.pickup ? (
              <CourierPickupLocationsCard
                copy={copy.pickup}
                places={places.data}
                failed={places.failed !== false}
                onRetry={places.retry}
              />
            ) : null}
            <CourierConnectionCard
              provider={provider}
              copy={copy.connection}
              rows={connectionRows(account?.saved ?? null, tested)}
            />
            {sideExtra}
            <CourierBillCard provider={provider} body={copy.billBody} />
          </>
        }
      />
    </div>
  )
}
