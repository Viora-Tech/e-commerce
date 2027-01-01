import { siteConfig } from '@commerce/config/site'
import { FileText, MessageSquare } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import DataCard from '@/components/layout/data-card'
import IconBadge from '@/components/layout/icon-badge'
import { TILE } from '@/components/status/tile-tone'
import { appGuideUrl } from '@/lib/app-guide-url'

type HomeHelpRowProps = {
  copy: {
    helpTitle: string
    helpBody: string
    helpAction: string
    helpGreeting: string
    docsTitle: string
    docsBody: string
    docsAction: string
  }
}

/**
 * Upcart's Help & Support row: "Need help?" opens a WhatsApp chat with us, "Read the guide" the
 * app's merchant guide page (the Apps page until the cart drawer has its own).
 */
export default function HomeHelpRow({ copy }: HomeHelpRowProps) {
  // Render logic
  const chat = `https://wa.me/${siteConfig.contact.whatsappNumber}?text=${encodeURIComponent(copy.helpGreeting)}`
  const cards = [
    {
      key: 'help',
      icon: MessageSquare,
      tone: TILE.chat,
      title: copy.helpTitle,
      body: copy.helpBody,
      action: copy.helpAction,
      href: chat,
    },
    {
      key: 'docs',
      icon: FileText,
      tone: TILE.guides,
      title: copy.docsTitle,
      body: copy.docsBody,
      action: copy.docsAction,
      href: appGuideUrl('cart-upsell'),
    },
  ]
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      {cards.map((c) => (
        <DataCard key={c.key}>
          <div className="flex flex-wrap items-center gap-3">
            <IconBadge icon={c.icon} tone={c.tone} size="sm" />
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="text-body-strong">{c.title}</span>
              <span className="text-caption text-muted-foreground">{c.body}</span>
            </div>
            <Button
              size="sm"
              variant="outline"
              nativeButton={false}
              render={<a href={c.href} target="_blank" rel="noopener noreferrer" />}
            >
              {c.action}
            </Button>
          </div>
        </DataCard>
      ))}
    </div>
  )
}
