'use client'

import type { CartDrawerState } from '@commerce/core'
import { ArrowLeftRight } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { Slider } from '@commerce/ui/shadcn/slider'
import { useState } from 'react'
import { toast } from 'sonner'
import DataCard from '@/components/layout/data-card'
import IconBadge from '@/components/layout/icon-badge'
import Link from '@/components/layout/link'
import StatusChip from '@/components/layout/status-chip'
import { TILE } from '@/components/status/tile-tone'
import { cartUpsellExtrasContent } from '@/data/cart-upsell-extras'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'

type AbTestCardProps = {
  versionB: CartDrawerState['versionB']
  /** Version A is live (B cannot run without it). */
  aLive: boolean
  onChanged: () => void
}

const EDITOR = '/apps/cart-upsell/editor?version=b'

/** A slider's value as one number. */
const firstValue = (v: number | readonly number[]): number =>
  typeof v === 'number' ? v : (v[0] ?? 50)

/**
 * The A/B test: start Version B (a copy of A), edit and publish it, set the share of visitors
 * who see it, and end the test (keeping B's look or not). Both versions share A's rewards and
 * offers, so checkout charges the same whichever one a shopper sees.
 */
export default function AbTestCard({ versionB, aLive, onChanged }: AbTestCardProps) {
  // Hooks
  const { ab: copy } = useCopy(cartUpsellExtrasContent)
  const [busy, setBusy] = useState(false)
  const [traffic, setTraffic] = useState(versionB?.trafficPercent ?? 50)

  // Event handlers
  const run = async (work: () => Promise<unknown>, done: string) => {
    setBusy(true)
    try {
      await work()
      toast.success(done)
      onChanged()
    } catch (err) {
      toast.error(errorText(err, copy.failed))
    } finally {
      setBusy(false)
    }
  }

  const handleTraffic = (v: number | readonly number[]) => setTraffic(firstValue(v))

  const handleCommit = (v: number | readonly number[]) =>
    run(() => api.cartUpsell.setTraffic({ percent: firstValue(v) }), copy.saved)

  // Early returns
  if (!versionB) {
    return (
      <DataCard>
        <div className="flex flex-wrap items-center gap-3">
          <IconBadge icon={ArrowLeftRight} tone={TILE.ab} size="sm" />
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="text-body-strong">{copy.title}</span>
            <span className="text-caption text-muted-foreground">{copy.body}</span>
          </div>
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => run(() => api.cartUpsell.startTest(), copy.started)}
          >
            {copy.start}
          </Button>
        </div>
      </DataCard>
    )
  }

  // Render logic
  return (
    <DataCard
      title={copy.title}
      action={
        <StatusChip tone={versionB.live ? 'success' : 'neutral'}>
          {versionB.live ? copy.live : copy.paused}
        </StatusChip>
      }
    >
      <div className="flex flex-col gap-4">
        <p className="text-body text-muted-foreground">{copy.body}</p>
        <p className="rounded-md bg-muted px-3 py-2 text-caption text-muted-foreground">
          {copy.money}
        </p>

        <div className="flex flex-col gap-2">
          <div className="flex items-baseline justify-between gap-3">
            <span className="text-body">{copy.traffic}</span>
            <span className="text-body-strong tabular-nums">{traffic}%</span>
          </div>
          <Slider
            min={1}
            max={99}
            step={1}
            value={[traffic]}
            onValueChange={handleTraffic}
            onValueCommitted={handleCommit}
            aria-label={copy.traffic}
          />
          <p className="text-caption text-muted-foreground">{copy.trafficHelp}</p>
        </div>
        {!aLive ? <p className="text-caption text-muted-foreground">{copy.needsA}</p> : null}
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" nativeButton={false} render={<Link href={EDITOR} />}>
            {copy.editB}
          </Button>
          {versionB.live ? (
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => run(() => api.cartUpsell.unpublish({ version: 'b' }), copy.saved)}
            >
              {copy.unpublishB}
            </Button>
          ) : (
            <Button
              disabled={busy || !aLive}
              onClick={() => run(() => api.cartUpsell.publish({ version: 'b' }), copy.live)}
            >
              {copy.publishB}
            </Button>
          )}
          <Button
            variant="ghost"
            disabled={busy}
            onClick={() => run(() => api.cartUpsell.endTest({ keep: false }), copy.ended)}
          >
            {copy.end}
          </Button>
          <Button
            variant="ghost"
            disabled={busy}
            onClick={() => run(() => api.cartUpsell.endTest({ keep: true }), copy.ended)}
          >
            {copy.keepB}
          </Button>
        </div>
        <p className="text-caption text-muted-foreground">{copy.keepHelp}</p>
      </div>
    </DataCard>
  )
}
