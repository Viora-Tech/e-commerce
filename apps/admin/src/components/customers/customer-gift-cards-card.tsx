'use client'

import { permissions } from '@commerce/core/permissions'
import { Plus } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import DataCard from '@/components/layout/data-card'
import EmptyState from '@/components/layout/empty-state'
import Link from '@/components/layout/link'
import StatusLabel from '@/components/status/status-label'
import { customerGiftCardsContent } from '@/data/customer-gift-cards'
import { customerPageContent } from '@/data/customer-page'
import { useCopy, useLocale } from '@/hooks/use-copy'
import { useLoad } from '@/hooks/use-load'
import { usePermissions } from '@/hooks/use-permissions'
import { api } from '@/lib/api-client'
import { formatPaise } from '@/lib/money'
import { routes } from '@/lib/routes'

type CustomerGiftCardsCardProps = { customerId: string }

type CardRow = Awaited<ReturnType<typeof api.giftCards.forCustomer>>[number]

/**
 * The gift cards issued to this customer (#992), a small card in the side column: what is left
 * on the active ones, Issue (the gift card page), and each card by its last four characters,
 * balance and state, opening its page. The full code is never shown again after issue.
 */
export default function CustomerGiftCardsCard({ customerId }: CustomerGiftCardsCardProps) {
  // Hooks
  const copy = useCopy(customerGiftCardsContent)
  const page = useCopy(customerPageContent)
  const locale = useLocale()
  const { hasPermission } = usePermissions()
  const { data, failed } = useLoad(() => api.giftCards.forCustomer({ customerId }), [customerId])

  // Early returns
  // A failed read shows no card, as before.
  if (failed) return null

  // Render logic
  const cards: CardRow[] = data ?? []
  const balance = cards
    .filter((c) => c.state === 'active')
    .reduce((sum, c) => sum + c.balancePaise, 0)

  return (
    <DataCard
      title={copy.heading}
      action={
        hasPermission(permissions.PRODUCTS_WRITE) ? (
          <Button
            size="sm"
            variant="outline"
            render={<Link href={routes.products.newGiftCard()} />}
            nativeButton={false}
          >
            <Plus aria-hidden="true" />
            {page.giftCards.issue}
          </Button>
        ) : null
      }
    >
      {data && cards.length === 0 ? (
        <EmptyState variant="inline" body={page.giftCards.empty} />
      ) : (
        <div className="flex flex-col gap-3">
          <div className="flex items-baseline justify-between gap-3">
            <span className="text-caption text-muted-foreground">
              {data ? page.giftCards.count(cards.length) : page.giftCards.balance}
            </span>
            <span className="text-card-title tabular-nums text-ink-strong">
              {formatPaise(balance, locale)}
            </span>
          </div>
          <ul className="flex flex-col divide-y divide-line">
            {cards.map((c) => (
              <li key={c.id} className="py-2 first:pt-0 last:pb-0">
                <Link
                  href={routes.products.giftCard(c.id)}
                  className="flex items-center justify-between gap-3 hover:underline"
                >
                  <span className="min-w-0">
                    <span className="block text-body text-foreground">
                      {copy.ending(c.lastCharacters)}
                    </span>
                    <span className="block text-caption text-muted-foreground">
                      {copy.balance(
                        formatPaise(c.balancePaise, locale),
                        formatPaise(c.initialValuePaise, locale),
                      )}
                    </span>
                  </span>
                  <StatusLabel kind="giftCard" value={c.state} variant="soft" />
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}
    </DataCard>
  )
}
