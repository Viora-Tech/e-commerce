'use client'

import type { AdsAccountInfo } from '@commerce/core'
import { CircleCheck, RefreshCw, TriangleAlert } from '@commerce/ui/icons'
import { Alert, AlertDescription, AlertTitle } from '@commerce/ui/shadcn/alert'
import { Button } from '@commerce/ui/shadcn/button'
import { Card } from '@commerce/ui/shadcn/card'
import { metaAdsContent } from '@/data/meta-ads'
import { useCopy, useFormat } from '@/hooks/use-copy'

type AdsSyncBarProps = {
  account: AdsAccountInfo
  syncing: boolean
  onSync: () => void
  onReconnect: () => void
}

/** "Results synced from Meta · Ad account … · Last sync 12 min ago · Sync now", or what went wrong. */
export default function AdsSyncBar({ account, syncing, onSync, onReconnect }: AdsSyncBarProps) {
  // Hooks
  const { sync: copy } = useCopy(metaAdsContent)
  const f = useFormat()

  // Early returns
  if (account.status === 'expired') {
    return (
      <Alert
        tone="danger"
        action={
          <Button size="sm" variant="outline" onClick={onReconnect}>
            {copy.reconnect}
          </Button>
        }
      >
        <TriangleAlert />
        <AlertTitle>{copy.expired}</AlertTitle>
        <AlertDescription>{account.lastSyncError ?? copy.expiredBody}</AlertDescription>
      </Alert>
    )
  }
  if (account.status === 'error') {
    return (
      <Alert
        tone="warning"
        action={
          <Button size="sm" variant="outline" loading={syncing} onClick={onSync}>
            {copy.now}
          </Button>
        }
      >
        <TriangleAlert />
        <AlertTitle>{copy.failed}</AlertTitle>
        <AlertDescription>{account.lastSyncError}</AlertDescription>
      </Alert>
    )
  }

  // Render logic
  return (
    <Card className="flex flex-row flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3">
      <CircleCheck className="size-4 shrink-0 text-success" aria-hidden />
      <span className="text-body font-medium text-ink-strong">{copy.ok}</span>
      <span className="min-w-0 flex-1 truncate text-body text-muted-foreground">
        {copy.account(account.name ?? account.id ?? '')}
      </span>
      <span className="text-caption text-muted-foreground">
        {account.lastSyncAt ? copy.last(f.ago(account.lastSyncAt)) : copy.never}
      </span>
      <Button size="sm" variant="outline" loading={syncing} onClick={onSync}>
        <RefreshCw data-icon="inline-start" />
        {copy.now}
      </Button>
    </Card>
  )
}
