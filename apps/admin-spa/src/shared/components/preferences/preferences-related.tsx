import { Button } from '@commerce/ui/shadcn/button'
import Link from '@/components/layout/link'
import { preferencesContent } from '@/data/preferences'
import { useCopy } from '@/hooks/use-copy'
import { routes } from '@/lib/routes'
import PreferencesSection from './preferences-section'

/** Links out to the favicon, URL redirects and domains instead of repeating them here. */
export default function PreferencesRelated() {
  // Hooks
  const copy = useCopy(preferencesContent.related)

  // Derived
  /** Storefront settings Shopify keeps near Preferences that live on their own pages here. */
  const rows = [
    { key: 'favicon', href: routes.onlineStore.themes(), ...copy.favicon },
    { key: 'redirects', href: routes.content.redirects(), ...copy.redirects },
    { key: 'domains', href: routes.settings.domains(), ...copy.domains },
  ] as const

  // Render logic
  return (
    <PreferencesSection title={copy.heading} description={copy.body}>
      {rows.map((row) => (
        <div
          key={row.key}
          className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 border-b border-hairline py-4 first:pt-0 last:border-b-0 last:pb-0"
        >
          <div className="flex min-w-0 flex-1 basis-60 flex-col gap-0.5">
            <p className="text-body font-semibold text-ink-strong">{row.title}</p>
            <p className="text-caption text-muted-foreground">{row.body}</p>
          </div>
          <Button
            variant="outline"
            className="ml-auto"
            render={<Link href={row.href} />}
            nativeButton={false}
          >
            {row.link}
          </Button>
        </div>
      ))}
    </PreferencesSection>
  )
}
