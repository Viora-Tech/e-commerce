'use client'

import { Button } from '@commerce/ui/shadcn/button'
import Link from '@/components/layout/link'
import { cartUpsellSuggestionsContent } from '@/data/cart-upsell-suggestions'
import { useCopy } from '@/hooks/use-copy'
import { routes } from '@/lib/routes'
import type { SuggestionListRow } from './suggestions-types'

type SuggestionsListRowProps = {
  row: SuggestionListRow
  /** On the Live tab: what shoppers see now, so there is nothing to approve. */
  live: boolean
  busy: boolean
  onApprove: () => void
}

type ListCopy = (typeof cartUpsellSuggestionsContent)['list']

/** The one line under the picks: the first of these that applies. */
function noteOf(row: SuggestionListRow, live: boolean, copy: ListCopy): string | null {
  if (live) return row.edited ? copy.edited : null
  if (row.check) return row.check
  if (row.isLive) return copy.stillLive
  if (row.inBox.length > 0) return copy.inBox(row.inBox.join(', '), row.inBox.length)
  return row.together.length > 0 ? copy.together : null
}

/** One product: what the cart offers with it, in order, why, and Edit and Approve. */
export default function SuggestionsListRow({
  row,
  live,
  busy,
  onApprove,
}: SuggestionsListRowProps) {
  // Hooks
  const { list: copy } = useCopy(cartUpsellSuggestionsContent)

  // Render logic
  const nothing = !live && row.status === 'nothing_fits'
  const note = noteOf(row, live, copy)
  const none = row.edited ? copy.youRemoved : copy.nothing
  return (
    <li className="grid items-center gap-x-4 gap-y-2 px-5 py-3 md:grid-cols-[15.6rem_minmax(0,1fr)_10rem]">
      <p className="min-w-0 text-body font-medium wrap-anywhere text-ink-strong">{row.title}</p>
      <div className="flex min-w-0 flex-col gap-1.5">
        {row.picks.length > 0 ? (
          <ol className="flex flex-wrap gap-1.5">
            {row.picks.map((p) => (
              <li
                key={p.productId}
                className="max-w-full truncate rounded-md border border-border px-2 py-1 text-period font-medium text-foreground"
              >
                {p.title}
              </li>
            ))}
          </ol>
        ) : (
          <p className="text-body text-muted-foreground">{nothing ? none : copy.gone}</p>
        )}
        {note ? <p className="text-caption text-muted-foreground">{note}</p> : null}
      </div>
      <div className="flex gap-2 md:justify-end">
        <Button
          variant="outline"
          size="sm"
          nativeButton={false}
          aria-label={nothing ? copy.chooseLabel(row.title) : copy.editLabel(row.title)}
          render={<Link href={routes.apps.page('cart-upsell', 'suggestions', row.productId)} />}
        >
          {nothing ? copy.choose : copy.edit}
        </Button>
        {live || nothing || row.picks.length === 0 ? null : (
          <Button
            variant="outline"
            size="sm"
            disabled={busy}
            aria-label={copy.approveLabel(row.title)}
            onClick={onApprove}
          >
            {copy.approve}
          </Button>
        )}
      </div>
    </li>
  )
}
