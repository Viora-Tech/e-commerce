'use client'

import { useState } from 'react'
import { cartUpsellDrawerContent as copy } from '../../data/cart-upsell-drawer'
import Icon from '../icon'
import { CHIP, SMALL_BUTTON, TEXT_BUTTON } from './cart-upsell-styles'

type CartDrawerCodeProps = {
  linkText: string
  /** The code on the cart, while it works. */
  code: string | null
  /** The saved code stopped working. */
  rejected: boolean
  pending: boolean
  onApply: (code: string) => Promise<string | null>
  onRemove: () => void
}

/**
 * The discount code, folded into a link until asked for. An applied code shows as a chip with
 * a remove button; the server checks every code with checkout's own rules.
 */
export default function CartDrawerCode({
  linkText,
  code,
  rejected,
  pending,
  onApply,
  onRemove,
}: CartDrawerCodeProps) {
  // Hooks
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  // Event handlers
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    const typed = draft.trim()
    if (!typed) return
    setBusy(true)
    const failed = await onApply(typed)
    setBusy(false)
    setError(failed)
    if (!failed) {
      setDraft('')
      setOpen(false)
    }
  }

  // Render logic
  return (
    <div className="flex flex-col gap-2 px-5 pt-3">
      {code ? (
        <div className="flex flex-wrap items-center gap-2">
          <span className={CHIP}>
            {code}
            <button
              type="button"
              className="inline-flex cursor-pointer border-0! bg-transparent! p-0! text-inherit! shadow-none!"
              aria-label={copy.removeCode(code)}
              disabled={pending}
              onClick={onRemove}
            >
              <Icon name="close" size={12} />
            </button>
          </span>
        </div>
      ) : open ? (
        <form className="flex gap-2" onSubmit={handleSubmit}>
          <input
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder={copy.codePlaceholder}
            aria-label={copy.codePlaceholder}
            autoCapitalize="characters"
            className="h-9 min-w-0 flex-1 rounded-(--cu-radius) border border-(--cu-line) bg-(--cu-bg) px-3 text-[0.8125rem] text-(--cu-ink)"
          />
          <button type="submit" className={SMALL_BUTTON} disabled={busy || pending}>
            {copy.apply}
          </button>
        </form>
      ) : (
        <button type="button" className={`${TEXT_BUTTON} self-start`} onClick={() => setOpen(true)}>
          {linkText}
        </button>
      )}
      {error ? <p className="m-0 text-[0.75rem] text-(--cu-muted)">{error}</p> : null}
      {rejected && !code ? (
        <p className="m-0 text-[0.75rem] text-(--cu-muted)">{copy.codeDropped}</p>
      ) : null}
    </div>
  )
}
