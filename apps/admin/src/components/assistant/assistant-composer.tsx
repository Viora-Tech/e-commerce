'use client'

import { ASSISTANT_MAX_MESSAGE } from '@commerce/ai/client'
import { ArrowUp } from '@commerce/ui/icons'
import { useEffect, useRef, useState } from 'react'
import { assistantContent } from '@/data/assistant'
import { useCopy } from '@/hooks/use-copy'
import DictationButton from './dictation-button'

type AssistantComposerProps = {
  busy: boolean
  onSend: (message: string) => void
  onStop: () => void
}

/**
 * The message box in Beautiful UI's Prompt Bar look (MIT, beautifului.dev): one rounded field,
 * the text on top and the controls under it, a mic where the browser can listen and a square
 * send key that darkens once there is something to send. Grows with the text, Enter sends,
 * Shift+Enter breaks the line.
 */
export default function AssistantComposer({ busy, onSend, onStop }: AssistantComposerProps) {
  // Hooks
  const copy = useCopy(assistantContent)
  const [draft, setDraft] = useState('')
  const [listening, setListening] = useState(false)
  const field = useRef<HTMLTextAreaElement>(null)
  /** What was typed before dictation started; heard words go after it. */
  const typed = useRef('')
  useEffect(() => {
    field.current?.focus()
  }, [])

  // Helpers
  const submit = () => {
    if (!draft.trim() || busy) return
    onSend(draft)
    setDraft('')
  }

  // Event handlers
  const handleKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault()
      submit()
    }
  }

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault()
    submit()
  }

  const handleListening = (on: boolean) => {
    if (on) typed.current = draft.trim() ? `${draft.trim()} ` : ''
    setListening(on)
    if (!on) field.current?.focus()
  }

  const handleHeard = (text: string) =>
    setDraft(`${typed.current}${text}`.slice(0, ASSISTANT_MAX_MESSAGE))

  // Render logic
  const canSend = draft.trim().length > 0 && !busy

  return (
    <form
      onSubmit={handleSubmit}
      className="flex flex-col gap-1.5 rounded-2xl border border-input bg-card p-2 shadow-xs transition-[border-color,box-shadow] duration-150 focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/30"
    >
      <textarea
        ref={field}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={handleKeyDown}
        placeholder={listening ? copy.panel.listening : copy.panel.placeholder}
        aria-label={copy.panel.placeholder}
        maxLength={ASSISTANT_MAX_MESSAGE}
        rows={1}
        className="field-sizing-content max-h-40 min-h-9 w-full resize-none bg-transparent px-1.5 py-1 text-base leading-snug text-foreground outline-none [overflow-wrap:anywhere] placeholder:text-muted-foreground md:text-body"
      />
      <div className="flex items-center justify-end gap-1">
        <DictationButton onText={handleHeard} onListening={handleListening} disabled={busy} />
        {busy ? (
          <button
            type="button"
            onClick={onStop}
            className="flex h-8 shrink-0 items-center rounded-lg border border-input bg-card px-3 text-caption font-medium text-foreground transition-[background-color,scale] duration-150 ease-out hover:bg-muted active:scale-[0.97]"
          >
            {copy.panel.stop}
          </button>
        ) : (
          <button
            type="submit"
            disabled={!canSend}
            aria-label={copy.panel.send}
            className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-foreground text-background transition-[background-color,color,scale] duration-200 enabled:active:scale-[0.94] disabled:bg-muted disabled:text-muted-foreground"
          >
            <ArrowUp className="size-4" aria-hidden="true" />
          </button>
        )}
      </div>
    </form>
  )
}
