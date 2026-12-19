'use client'

import { Button } from '@commerce/ui/shadcn/button'
import Link from '@/components/layout/link'
import NoticeBar from '@/components/layout/notice-bar'
import { cartUpsellSuggestionsContent } from '@/data/cart-upsell-suggestions'
import { useCopy } from '@/hooks/use-copy'
import { routes } from '@/lib/routes'

type SuggestionsNotUsedProps = { why: 'manual' | 'off' | 'not_live' }

/** Says why the live cart does not show approved picks, with the way to change it. */
export default function SuggestionsNotUsed({ why }: SuggestionsNotUsedProps) {
  // Hooks
  const { notUsed: copy } = useCopy(cartUpsellSuggestionsContent)

  // Render logic
  return (
    <NoticeBar
      action={
        <Button
          variant="outline"
          size="sm"
          nativeButton={false}
          render={<Link href={routes.apps.page('cart-upsell', 'editor')} />}
        >
          {copy.open}
        </Button>
      }
    >
      {copy[why]}
    </NoticeBar>
  )
}
