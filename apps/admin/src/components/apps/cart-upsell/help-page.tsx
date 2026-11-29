'use client'

import { siteConfig } from '@commerce/config/site'
import { FileText, MessageSquare, Video } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import IconBadge from '@/components/layout/icon-badge'
import PageHeader from '@/components/layout/page-header'
import SectionHead from '@/components/layout/section-head'
import StatusChip from '@/components/layout/status-chip'
import { cartUpsellHelpContent } from '@/data/cart-upsell-help'
import { useCopy } from '@/hooks/use-copy'
import { appGuideUrl } from '@/lib/app-guide-url'

const HOME = '/apps/cart-upsell'
const ROW = 'flex flex-col overflow-hidden rounded-xl border border-line bg-card sm:flex-row'
const THUMB = 'flex h-32 shrink-0 items-center justify-center bg-muted sm:h-auto sm:w-[16rem]'

/**
 * Upcart's Help & Support in our words: one row per way to get help (a picture on the left, the
 * title, a line and the action on the right): chat with us and our guide, then the short videos
 * to come, each marked Coming soon until it exists.
 */
export default function CartUpsellHelpPage() {
  // Hooks
  const copy = useCopy(cartUpsellHelpContent)

  // Render logic
  const chat = `https://wa.me/${siteConfig.contact.whatsappNumber}?text=${encodeURIComponent(copy.support.greeting)}`
  const ways = [
    { key: 'support', icon: MessageSquare, href: chat, ...copy.support },
    { key: 'guide', icon: FileText, href: appGuideUrl('cart-upsell'), ...copy.guide },
  ]
  return (
    <div className="mx-auto flex w-full max-w-[60rem] flex-col gap-6">
      <PageHeader title={copy.title} back={{ label: copy.back, href: HOME }} />
      {ways.map((w) => (
        <div key={w.key} className={ROW}>
          <div className={THUMB}>
            <IconBadge icon={w.icon} />
          </div>
          <div className="flex flex-col items-start gap-2 p-4">
            <h2 className="text-body-strong">{w.title}</h2>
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
      <section className="flex flex-col gap-3">
        <SectionHead title={copy.videos.title} intro={copy.videos.intro} />
        {copy.videos.items.map((v) => (
          <div key={v.title} className={ROW}>
            <div className={THUMB}>
              <Video aria-hidden className="size-8 text-muted-foreground" />
            </div>
            <div className="flex flex-col items-start gap-2 p-4">
              <h3 className="text-body-strong">{v.title}</h3>
              <p className="text-body text-muted-foreground">{v.line}</p>
              <StatusChip tone="neutral">{copy.videos.soon}</StatusChip>
            </div>
          </div>
        ))}
      </section>
    </div>
  )
}
