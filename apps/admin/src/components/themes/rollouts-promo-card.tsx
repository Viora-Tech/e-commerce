'use client'

import { siteConfig } from '@commerce/config/site'
import { cn } from '@commerce/ui/lib/utils'
import { Button } from '@commerce/ui/shadcn/button'
import { Card } from '@commerce/ui/shadcn/card'
import Link from '@/components/layout/link'
import { rolloutsContent } from '@/data/rollouts'
import { themesContent } from '@/data/themes'
import { useCopy } from '@/hooks/use-copy'
import { routes } from '@/lib/routes'

/** The picture's bars (Rollouts' own empty page draws the same four): day columns and tone. */
const BARS = [
  { key: 'launch', place: 'col-span-4 col-start-4', tone: 'border-warning-border bg-warning-soft' },
  { key: 'event', place: 'col-span-3 col-start-1', tone: 'border-violet-border bg-violet-soft' },
  { key: 'treatment', place: 'col-span-3 col-start-3', tone: 'border-info-border bg-info-soft' },
  {
    key: 'control',
    place: 'col-span-3 col-start-3',
    tone: 'border-success-border bg-success-soft',
  },
] as const

const ROLLOUTS_DOCS_URL = `${siteConfig.urls.docs}/merchant-guide/rollouts`

/**
 * Shopify's "Schedule changes to your online store" card under the live theme: the line with
 * Learn more (our merchant guide), Try Rollouts (our Markets › Rollouts) and, on the right, a small timeline drawn with theme tokens in
 * place of Shopify's photo.
 */
export default function RolloutsPromoCard() {
  // Hooks
  const copy = useCopy(themesContent.library.rollouts)
  const { empty: bars } = useCopy(rolloutsContent)

  // Render logic
  return (
    <Card
      inset="none"
      gap="none"
      className="grid items-stretch gap-4 p-2 pl-5 md:grid-cols-[1fr_35%]"
    >
      <div className="flex flex-col items-start gap-1 py-3">
        <h2 className="text-body font-semibold text-ink-strong">{copy.heading}</h2>
        <p className="text-body text-muted-foreground">
          {copy.body}{' '}
          <a
            href={ROLLOUTS_DOCS_URL}
            target="_blank"
            rel="noreferrer"
            className="font-semibold text-ink-strong hover:underline"
          >
            {copy.learnMore}
          </a>
        </p>
        <Button
          variant="outline"
          size="sm"
          className="mt-3"
          nativeButton={false}
          render={<Link href={routes.rollouts.list()} />}
        >
          {copy.action}
        </Button>
      </div>
      <div
        aria-hidden="true"
        className="hidden grid-cols-8 content-center gap-y-1.5 rounded-lg bg-muted p-4 md:grid"
      >
        {BARS.map((b) => (
          <span
            key={b.key}
            className={cn(
              'flex h-5 items-center rounded-full border px-2 text-micro font-medium text-foreground',
              b.place,
              b.tone,
            )}
          >
            {bars.bars[b.key]}
          </span>
        ))}
      </div>
    </Card>
  )
}
