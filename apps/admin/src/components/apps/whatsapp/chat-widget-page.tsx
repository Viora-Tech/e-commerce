'use client'

import { Inbox, MessageSquare, ShoppingBag } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import { Button } from '@commerce/ui/shadcn/button'
import DataCard from '@/components/layout/data-card'
import Link from '@/components/layout/link'
import PageColumns from '@/components/layout/page-columns'
import PageHeader from '@/components/layout/page-header'
import { whatsappHomeContent } from '@/data/whatsapp-home'
import { useCopy } from '@/hooks/use-copy'
import { useLoad } from '@/hooks/use-load'
import { api } from '@/lib/api-client'
import { routes } from '@/lib/routes'
import type { Setup } from './whatsapp-state'

/** The live theme's Customize link; the themes list when the store has no live theme. */
async function editorHref(): Promise<string> {
  const themes = await api.themes.list().catch(() => [])
  const live = themes.find((t) => t.role === 'main')
  return live ? routes.onlineStore.themeEditor(live.id) : routes.onlineStore.themes()
}

/**
 * Apps → WhatsApp → Chat widget (CK's storefront chat button screen): how to add the theme's
 * "WhatsApp chat button" section and the product page's "Ask on WhatsApp" link, the number they
 * should use, where replies land, and a picture of the button on the store.
 */
export default function WhatsappChatWidgetPage() {
  // Hooks
  const copy = useCopy(whatsappHomeContent)
  const { data: editor } = useLoad<string>(editorHref)
  const { data: setup } = useLoad<Setup>(() => api.platformApps.whatsappSetup())

  // Render logic
  const words = copy.widget
  const number = setup?.number?.label ?? null

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title={words.title}
        summary={words.intro}
        actions={
          <Button
            nativeButton={false}
            disabled={!editor}
            render={<Link href={editor ?? routes.onlineStore.themes()} />}
          >
            {words.openEditor}
          </Button>
        }
      />
      <PageColumns
        main={
          <div className="flex flex-col gap-4">
            <DataCard title={words.howTitle}>
              <ol className="flex list-decimal flex-col gap-1.5 pl-5 text-body text-foreground">
                {words.steps.map((s) => (
                  <li key={s}>{s}</li>
                ))}
              </ol>
            </DataCard>
            <DataCard title={words.numberTitle} subtitle={words.numberHelp}>
              <p className="text-body font-medium tabular-nums">{number ?? words.noNumber}</p>
            </DataCard>
            <DataCard flush>
              <ul>
                {[
                  { icon: ShoppingBag, title: words.productTitle, body: words.productBody },
                  { icon: Inbox, title: words.inboxTitle, body: words.inboxBody },
                ].map((row, i) => (
                  <li
                    key={row.title}
                    className={cn('flex gap-3 px-4 py-3.5', i > 0 && 'border-hairline border-t')}
                  >
                    <row.icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                    <span className="flex flex-col gap-0.5">
                      <span className="text-body font-medium text-ink-strong">{row.title}</span>
                      <span className="text-caption text-muted-foreground">{row.body}</span>
                    </span>
                  </li>
                ))}
              </ul>
            </DataCard>
          </div>
        }
        side={
          <DataCard title={words.previewTitle}>
            <div className="relative flex h-72 flex-col justify-end overflow-hidden rounded-lg border border-hairline bg-muted/40 p-3">
              <div className="mb-3 ml-auto max-w-[14rem] rounded-xl bg-card p-3 text-caption text-foreground shadow-sm">
                {words.previewGreeting}
              </div>
              <span className="ml-auto inline-flex items-center gap-2 rounded-full bg-[#25d366] px-4 py-2 text-caption font-semibold text-white shadow-sm">
                <MessageSquare className="size-4" aria-hidden="true" />
                {words.previewButton}
              </span>
            </div>
          </DataCard>
        }
      />
    </div>
  )
}
