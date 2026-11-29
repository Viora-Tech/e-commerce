'use client'

import { siteConfig } from '@commerce/config/site'
import { FileText, MessageSquare, Video } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import IconBadge from '@/components/layout/icon-badge'
import SectionHead from '@/components/layout/section-head'
import StatusChip from '@/components/layout/status-chip'
import { TILE } from '@/components/status/tile-tone'
import { cartUpsellHelpContent } from '@/data/cart-upsell-help'
import { useCopy } from '@/hooks/use-copy'
import { appGuideUrl } from '@/lib/app-guide-url'

const ROW = 'flex flex-col overflow-hidden rounded-xl border border-line bg-card sm:flex-row'
const THUMB = 'flex h-32 shrink-0 items-center justify-center sm:h-auto'

/**
 * Upcart's Help & Support in our words, at the bottom of the Settings page: one row per way to
 * get help (a tinted picture on the left, the title, a line and the action on the right): chat
 * with us (green) and our guide (blue), then the short videos to come (violet), each marked
 * Coming soon until it exists.
 */
export default function CartUpsellHelpSection() {
  // Hooks
  const copy = useCopy(cartUpsellHelpContent)

  // Render logic
  const chat = `https://wa.me/${siteConfig.contact.whatsappNumber}?text=${encodeURIComponent(copy.support.greeting)}`
  const ways = [
    {
      key: 'support',
      icon: MessageSquare,
      tone: TILE.chat,
      panel: 'bg-success-soft/50',
      href: chat,
      ...copy.support,
    },
    {
      key: 'guide',
      icon: FileText,
      tone: TILE.guides,
      panel: 'bg-info-soft/50',
      href: appGuideUrl('cart-upsell'),
      ...copy.guide,
    },
  ]
  return (
    <div className="flex flex-col gap-6">
      <section className="flex flex-col gap-3">
        <SectionHead title={copy.title} intro={copy.intro} />
        {ways.map((w) => (
          <div key={w.key} className={ROW}>
            <div className={`${THUMB} sm:w-[14rem] ${w.panel}`}>
              <IconBadge icon={w.icon} tone={w.tone} />
            </div>
            <div className="flex flex-col items-start gap-2 p-4">
              <h3 className="text-body-strong">{w.title}</h3>
              <p className="text-body text-muted-foreground">{w.body}</p>
              <Button
                size="sm"
                variant="outline"
                nativeButton={false}
                render={<a href={w.href} target="_blank" rel="noopener noreferrer" />}
              >
                {w.action}
              </Button>
            </div>
          </div>
        ))}
      </section>
      <section className="flex flex-col gap-3">
        <SectionHead title={copy.videos.title} intro={copy.videos.intro} />
        <div className="grid gap-3 md:grid-cols-2">
          {copy.videos.items.map((v) => (
            <div key={v.title} className={ROW}>
              <div className={`${THUMB} bg-violet-soft/50 sm:w-[8.75rem]`}>
                <IconBadge icon={Video} tone={TILE.media} />
              </div>
              <div className="flex flex-col items-start gap-2 p-4">
                <h3 className="text-body-strong">{v.title}</h3>
                <p className="text-body text-muted-foreground">{v.line}</p>
                <StatusChip tone="neutral">{copy.videos.soon}</StatusChip>
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  )
}
