'use client'

/**
 * SOURCE OF TRUTH KEYWORDS: ProviderOverviewPage, OverviewCopy, OverviewList
 * WHAT:  a provider app's Overview (`/apps/<id>`): connected (and tested) status, what to do next,
 *        and the lists of what the app can and cannot do.
 * WHY:   one owner instead of four copies (Delhivery, Shiprocket, RapidShyp, Decentro); the
 *        "tested" badge reads the same cosmetic flag ProviderConnectPage sets.
 * WHERE: components/apps/{delhivery,shiprocket,rapidshyp,decentro}/overview-page.tsx.
 */

import { PlugConnect } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { Skeleton } from '@commerce/ui/shadcn/skeleton'
import { type ReactNode, useEffect, useState } from 'react'
import CourierActiveCard from '@/components/couriers/courier-active-card'
import DataCard from '@/components/layout/data-card'
import Link from '@/components/layout/link'
import StatusChip from '@/components/layout/status-chip'
import { appsContent } from '@/data/apps'
import { useCopy } from '@/hooks/use-copy'
import { useLoad } from '@/hooks/use-load'
import { routes } from '@/lib/routes'
import { useStorageScope } from '@/lib/storage-scope'
import LoadFailedState from './load-failed-state'
import OverviewListCard, { type OverviewList } from './overview-list-card'
import {
  type FieldValues,
  loadProviderSettings,
  readTestedFlag,
  type SettingsKind,
} from './provider-settings'

type OverviewCopy = {
  title: string
  subtitle: string
  notConnected: string
  connectCta: string
  connected: string
  connectedAndTested: string
}

type ProviderOverviewPageProps = {
  providerId: string
  kind: SettingsKind
  icon: ReactNode
  copy: OverviewCopy
  /** Extra condition, on top of being enabled, for "connected" (e.g. keys saved). */
  isConnected?: (saved: FieldValues) => boolean
  /** Badges shown next to "Connected". */
  badges?: (saved: FieldValues) => ReactNode
  /** Under the badges when connected: where to go next. */
  connectedBody: (saved: FieldValues) => ReactNode
  lists: OverviewList[]
  /** Cards after the lists (a courier's tracking webhook address). */
  footer?: ReactNode
}

export type { OverviewList }

type Status = { connected: boolean; saved: FieldValues }

const always = () => true

export default function ProviderOverviewPage({
  providerId,
  kind,
  icon,
  copy,
  isConnected = always,
  badges,
  connectedBody,
  lists,
  footer,
}: ProviderOverviewPageProps) {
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
  const extraBadges = status && badges ? badges(status.saved) : null
  const connectedBadge = (
    <StatusChip tone="success" className="w-fit">
      {tested ? copy.connectedAndTested : copy.connected}
    </StatusChip>
  )

  return (
    <div className="flex flex-col gap-4">
      <DataCard
        title={
          <span className="inline-flex flex-wrap items-center gap-2">
            {copy.title}
            {status?.connected ? connectedBadge : null}
            {status?.connected ? extraBadges : null}
          </span>
        }
        icon={status?.connected ? undefined : icon}
      >
        {failed ? (
          <LoadFailedState heading={apps.couldNotLoad.connection} failed={failed} onRetry={retry} />
        ) : status === null ? (
          // The not-connected line and its button, so the card keeps its height.
          <div className="flex flex-col gap-3" aria-hidden="true">
            <span className="flex h-5 items-center">
              <Skeleton className="h-3.5 w-2/3" />
            </span>
            <Skeleton className="h-9 w-32 rounded-sm" />
          </div>
        ) : status.connected ? (
          <div className="flex flex-col items-start gap-3">{connectedBody(status.saved)}</div>
        ) : (
          <div className="flex flex-col gap-3">
            <p className="text-body text-muted-foreground">{copy.notConnected}</p>
            <Button
              className="w-fit"
              render={<Link href={routes.apps.connect(providerId)} />}
              nativeButton={false}
            >
              <PlugConnect aria-hidden="true" />
              {copy.connectCta}
            </Button>
          </div>
        )}
      </DataCard>

      {kind === 'shipping' && status?.connected ? (
        <CourierActiveCard providerId={providerId} />
      ) : null}
      {lists.map((list) => (
        <OverviewListCard key={list.heading} list={list} />
      ))}
      {footer}
    </div>
  )
}
