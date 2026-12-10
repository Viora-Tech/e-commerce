'use client'

import { formatPresentment } from '@commerce/core/markets'
import { Globe, TriangleAlert } from '@commerce/ui/icons'
import { Alert, AlertDescription, AlertTitle } from '@commerce/ui/shadcn/alert'
import { Button } from '@commerce/ui/shadcn/button'
import { FieldDescription } from '@commerce/ui/shadcn/field'
import { useCountryName } from '@/components/drafts/draft-country-name'
import type { DraftMarketInfo } from '@/components/drafts/use-draft-market'
import Link from '@/components/layout/link'
import { draftAbroadContent } from '@/data/draft-abroad'
import { useCopy } from '@/hooks/use-copy'
import { routes } from '@/lib/routes'

type DraftMarketNoteProps = {
  /** Null while the market is being looked up. */
  info: DraftMarketInfo | null
  /** The draft's total in paise, shown in the market's currency for the customer. */
  totalPaise: number
}

/**
 * Which market the draft's country sells under, under the Country picker. Abroad: the market,
 * that it is charged in rupees (as checkout charges it) and about what the customer sees in
 * their currency; no market selling there is a warning with "Create market" (Convert and Send
 * invoice stay off). India on the primary market says nothing.
 */
export default function DraftMarketNote({ info, totalPaise }: DraftMarketNoteProps) {
  // Hooks
  const { market: copy } = useCopy(draftAbroadContent)
  const nameOf = useCountryName()

  // Early returns
  if (!info) return null
  if (info.blocked) {
    const country = nameOf(info.country)
    return (
      <Alert tone="warning" className="mt-2">
        <TriangleAlert aria-hidden="true" />
        <AlertTitle>{copy.none(country)}</AlertTitle>
        <AlertDescription className="flex flex-col items-start gap-2">
          {copy.noneHelp}
          <Button
            variant="outline"
            size="sm"
            nativeButton={false}
            render={<Link href={routes.markets.newFor(info.country, country)} />}
          >
            {copy.create}
          </Button>
        </AlertDescription>
      </Alert>
    )
  }
  if (!info.market || info.market.isPrimary) return null

  // Render logic
  const foreign = info.pricing && info.market.currency !== 'INR'

  return (
    <div className="mt-1 flex flex-col gap-1">
      <FieldDescription className="flex items-center gap-1.5">
        <Globe aria-hidden="true" className="size-4 shrink-0" />
        {copy.sells(info.market.name)}
      </FieldDescription>
      {foreign ? (
        <FieldDescription>
          {copy.currency(info.market.currency)}{' '}
          {totalPaise > 0 ? copy.approx(formatPresentment(totalPaise, info.pricing)) : null}
        </FieldDescription>
      ) : null}
      {info.unsoldVariantIds.length > 0 ? (
        <p className="text-caption text-destructive">{copy.unsold(info.market.name)}</p>
      ) : null}
    </div>
  )
}
