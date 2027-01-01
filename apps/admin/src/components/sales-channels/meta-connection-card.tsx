'use client'

import type { SocialOverview } from '@commerce/core'
import { isLive, type MetaChannel, type SocialChannel } from '@commerce/core/sales-channels'
import { Button } from '@commerce/ui/shadcn/button'
import { useState } from 'react'
import { toast } from 'sonner'
import Link from '@/components/layout/link'
import { salesChannelsContent } from '@/data/sales-channels'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { chipStatus } from '@/lib/channel-status'
import { useRouter } from '@/lib/navigation'
import { routes } from '@/lib/routes'
import ChannelLogo from './channel-logo'
import ChannelStatusChip from './channel-status-chip'

type MetaConnectionCardProps = {
  /** The page this card sits on. */
  channel: SocialChannel
  surfaces: SocialOverview['meta']
}

/**
 * Shopify-style side list on the Meta page. Facebook, Instagram and WhatsApp share one Meta sign-in and catalog. Once one is on, the
 * others turn on here without signing in again; each keeps its own status and sales.
 */
export default function MetaConnectionCard({ channel, surfaces }: MetaConnectionCardProps) {
  // Hooks
  const router = useRouter()
  const copy = useCopy(salesChannelsContent.socialPage.meta)
  const names = useCopy(salesChannelsContent.social)
  const format = useFormat()
  const [busy, setBusy] = useState<MetaChannel | null>(null)

  // Event handlers
  const handleTurnOn = async (c: MetaChannel) => {
    setBusy(c)
    try {
      const r = await api.salesChannels.connect({
        channel: c,
        shares: ['catalog', 'prices'],
        account: null,
        catalog: 'all',
      })
      if (r.kind === 'redirect') return window.location.assign(r.url)
      toast.success(copy.joined(names[c].name))
      router.refresh()
    } catch {
      toast.error(copy.failed)
    } finally {
      setBusy(null)
    }
  }

  // Render logic
  const signedIn = surfaces.some((s) => isLive(s.state) && s.state.status !== 'disconnected')
  return (
    <section className="flex flex-col gap-2" aria-labelledby="meta-surfaces">
      <div className="flex flex-col">
        <h2 id="meta-surfaces" className="text-body font-semibold text-ink-strong">
          {copy.title}
        </h2>
        <p className="text-caption text-muted-foreground">{copy.subtitle}</p>
      </div>
      <ul className="flex flex-col">
        {surfaces.map((s) => {
          const on = isLive(s.state) && s.state.status !== 'disconnected'
          return (
            <li key={s.channel} className="flex items-center gap-2.5 py-1.5">
              <ChannelLogo
                channel={s.channel}
                size="sm"
                className="size-6 rounded [&_svg]:size-3.5"
              />
              <div className="flex min-w-0 flex-1 flex-col items-start">
                <span className="truncate text-body text-foreground">{names[s.channel].name}</span>
                <ChannelStatusChip status={chipStatus(s.state)} />
                <span className="text-caption text-muted-foreground">
                  {copy.sales(format.money(s.revenuePaise))}
                </span>
              </div>
              {s.channel === channel ? (
                <span className="shrink-0 text-caption text-muted-foreground">{copy.thisPage}</span>
              ) : signedIn && !on ? (
                <Button
                  variant="secondary"
                  size="sm"
                  loading={busy === s.channel}
                  disabled={busy !== null}
                  onClick={() => handleTurnOn(s.channel)}
                >
                  {copy.turnOn}
                </Button>
              ) : (
                <Button
                  variant="secondary"
                  size="sm"
                  nativeButton={false}
                  render={<Link href={routes.salesChannels.socialChannel(s.channel)} />}
                >
                  {copy.open}
                </Button>
              )}
            </li>
          )
        })}
      </ul>
    </section>
  )
}
