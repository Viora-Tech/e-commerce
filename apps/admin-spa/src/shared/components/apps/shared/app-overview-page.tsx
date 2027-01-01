'use client'

/**
 * SOURCE OF TRUTH KEYWORDS: AppOverviewPage
 * WHAT:  a connection app's Overview (`/apps/<id>`) in the app frame of Loyalty and Affiliates:
 *        the centred 50rem column, the page header with the connection chips, the setup bar
 *        while it is not connected (its one Connect button), what to do next once it is, then
 *        what the app can and cannot do.
 * WHY:   the owner (8 Dec 2026) wants Snapmint and ShipGlobal to look like the other apps, with
 *        the "not connected" call to action shown once.
 * WHERE: components/apps/{snapmint,shipglobal}/overview-page.tsx.
 */

import { type ReactNode, useEffect, useState } from 'react'
import CourierActiveCard from '@/components/couriers/courier-active-card'
import DataCard from '@/components/layout/data-card'
import DataCardSkeleton from '@/components/layout/data-card-skeleton'
import PageHeader from '@/components/layout/page-header'
import StatusChip from '@/components/layout/status-chip'
import { appsContent } from '@/data/apps'
import { useCopy } from '@/hooks/use-copy'
import { useLoad } from '@/hooks/use-load'
import { useStorageScope } from '@/lib/storage-scope'
import LoadFailedState from './load-failed-state'
import OverviewListCard, { type OverviewList } from './overview-list-card'
import {
  type FieldValues,
  loadProviderSettings,
  readTestedFlag,
  type SettingsKind,
} from './provider-settings'

type AppOverviewCopy = {
  title: string
  subtitle: string
  connected: string
  connectedAndTested: string
}

type AppOverviewPageProps = {
  providerId: string
  kind: SettingsKind
  copy: AppOverviewCopy
  /** Extra condition, on top of being enabled, for "connected" (e.g. keys saved). */
  isConnected?: (saved: FieldValues) => boolean
  /** Chips beside "Connected" in the header (Sandbox or Live). */
  badges?: (saved: FieldValues) => ReactNode
  /** The setup bar while the app is not connected: the steps and the one Connect button. */
  setup: (saved: FieldValues) => ReactNode
  /** The first card once connected: where to go next. */
  connectedBody: (saved: FieldValues) => ReactNode
  lists: OverviewList[]
}

type Status = { connected: boolean; saved: FieldValues }

const always = () => true

export default function AppOverviewPage({
  providerId,
  kind,
  copy,
  isConnected = always,
  badges,
  setup,
  connectedBody,
  lists,
}: AppOverviewPageProps) {
  // Hooks
  const storageScope = useStorageScope()
  const apps = useCopy(appsContent)
  const {
    data: status,
    failed,
    retry,
  } = useLoad<Status>(async () => {
    const r = await loadProviderSettings(kind)
    const saved = r.settings.providers[providerId] ?? {}
    return { connected: r.settings.enabled.includes(providerId) && isConnected(saved), saved }
  })
  const [tested, setTested] = useState(false)

  // biome-ignore lint/correctness/useExhaustiveDependencies: read once per mount
  useEffect(() => {
    setTested(readTestedFlag(storageScope, providerId))
  }, [])

  // Render logic
  const chips = status?.connected ? (
    <>
      <StatusChip tone="success">{tested ? copy.connectedAndTested : copy.connected}</StatusChip>
      {badges ? badges(status.saved) : null}
    </>
  ) : null

  return (
    // Loyalty's and Affiliates' column: about 50rem, centred.
    <div className="mx-auto flex w-full max-w-[50rem] flex-col gap-5">
      <PageHeader title={copy.title} summary={copy.subtitle} actions={chips} />
      {failed ? (
        <LoadFailedState heading={apps.couldNotLoad.connection} failed={failed} onRetry={retry} />
      ) : status === null ? (
        <DataCardSkeleton fields={0} lines={3} />
      ) : status.connected ? (
        <DataCard>
          <div className="flex flex-col items-start gap-3">{connectedBody(status.saved)}</div>
        </DataCard>
      ) : (
        setup(status.saved)
      )}
      {kind === 'shipping' && status?.connected ? (
        <CourierActiveCard providerId={providerId} />
      ) : null}
      {lists.map((list) => (
        <OverviewListCard key={list.heading} list={list} />
      ))}
    </div>
  )
}
