'use client'

import { XLogo } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@commerce/ui/shadcn/tooltip'
import { useState } from 'react'
import { toast } from 'sonner'
import ConfirmDialog from '@/components/layout/confirm-dialog'
import { socialContent } from '@/data/social'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'

type PostToXButtonProps = {
  /** The X copy waiting for the merchant. */
  targetId: string
  /** x.com/intent/post filled with the caption, hashtags and product link. */
  intentUrl: string
  /** Marked as posted: the list reads again. */
  onPosted: () => void
}

/**
 * "Post to X" (free X, no API keys): opens X's post box filled in, then asks "Did you post it?"
 * — Mark as posted publishes the copy here, Not now leaves it waiting.
 */
export default function PostToXButton({ targetId, intentUrl, onPosted }: PostToXButtonProps) {
  // Hooks
  const { queue: q, failedLoad } = useCopy(socialContent)
  const [asking, setAsking] = useState(false)

  // Event handlers
  const handleOpen = () => {
    window.open(intentUrl, '_blank', 'noopener,noreferrer')
    setAsking(true)
  }
  const handlePosted = async () => {
    try {
      await api.social.markPosted({ id: targetId })
      toast.success(q.markedPosted)
      onPosted()
    } catch (err) {
      toast.error(errorText(err, failedLoad))
      throw err
    }
  }

  // Render logic
  return (
    <>
      <Tooltip>
        <TooltipTrigger render={<Button size="xs" variant="outline" onClick={handleOpen} />}>
          <XLogo />
          {q.postToX}
        </TooltipTrigger>
        <TooltipContent side="top" className="max-w-64">
          {q.postToXTip}
        </TooltipContent>
      </Tooltip>
      <ConfirmDialog
        open={asking}
        onOpenChange={setAsking}
        title={q.didYouPost}
        body={q.didYouPostBody}
        confirmLabel={q.markPosted}
        cancelLabel={q.notNow}
        tone="default"
        onConfirm={handlePosted}
      />
    </>
  )
}
