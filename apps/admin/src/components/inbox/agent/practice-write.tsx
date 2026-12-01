'use client'

import { INBOX_TRAINING_ANSWER_MAX } from '@commerce/core/inbox'
import { Pencil } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { Popover, PopoverContent, PopoverTrigger } from '@commerce/ui/shadcn/popover'
import { Textarea } from '@commerce/ui/shadcn/textarea'
import { useState } from 'react'
import { inboxAgentContent } from '@/data/inbox-agent'
import { useCopy } from '@/hooks/use-copy'

type PracticeWriteProps = {
  disabled: boolean
  onSubmit: (answer: string) => Promise<boolean>
}

/** Shopify's "Write response instead": a small box under the button with "Submit your answer". */
export default function PracticeWrite({ disabled, onSubmit }: PracticeWriteProps) {
  // Hooks
  const copy = useCopy(inboxAgentContent.practice)
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)

  // Event handlers
  const handleSubmit = async () => {
    setSending(true)
    const ok = await onSubmit(text.trim())
    setSending(false)
    if (!ok) return
    setText('')
    setOpen(false)
  }

  // Render logic
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button type="button" variant="secondary" size="sm" disabled={disabled}>
            <Pencil aria-hidden="true" />
            {copy.write}
          </Button>
        }
      />
      <PopoverContent align="start" className="flex w-[17rem] flex-col gap-2 p-2">
        <Textarea
          aria-label={copy.writeLabel}
          rows={3}
          maxLength={INBOX_TRAINING_ANSWER_MAX}
          placeholder={copy.writePlaceholder}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <Button
          type="button"
          size="sm"
          className="self-end"
          disabled={text.trim() === '' || sending}
          onClick={handleSubmit}
        >
          {copy.submit}
        </Button>
      </PopoverContent>
    </Popover>
  )
}
