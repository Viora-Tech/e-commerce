'use client'

import { FileText } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import type { ActionItem } from '@/components/layout/action-menu'
import NoticeBar from '@/components/layout/notice-bar'
import { orderRequestsContent } from '@/data/order-requests'
import { useCopy } from '@/hooks/use-copy'

/** The GST invoices app's order action (plugin-gst-invoices), as `useOrderAppActions` names it. */
const CHALLAN_ACTION = 'app:gst-invoices/make-delivery-challan'

type ReplacementChallanNoticeProps = {
  /** The order replaces another one. */
  shown: boolean
  /** The order's app actions; the challan's is there only while the server would make one. */
  items: readonly ActionItem[]
}

/** A free replacement with no delivery challan yet: says so, with the button that makes it. */
export default function ReplacementChallanNotice({ shown, items }: ReplacementChallanNoticeProps) {
  // Hooks
  const { challan: copy } = useCopy(orderRequestsContent)

  // Early returns
  const action = shown ? items.find((i) => i.id === CHALLAN_ACTION && !i.disabled) : undefined
  if (!action) return null

  return (
    <NoticeBar
      action={
        <Button variant="outline" size="sm" onClick={() => action.onSelect?.()}>
          <FileText aria-hidden="true" />
          {copy.action}
        </Button>
      }
    >
      <span className="font-medium text-foreground">{copy.title}.</span> {copy.body}
    </NoticeBar>
  )
}
