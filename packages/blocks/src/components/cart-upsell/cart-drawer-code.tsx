'use client'

import { useState } from 'react'
import { cartUpsellDrawerContent as copy } from '../../data/cart-upsell-drawer'
import Icon from '../icon'
import { CHIP, SMALL_BUTTON } from './cart-upsell-styles'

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
 * The discount code (Upcart's): the field and Apply, always open, with the merchant's text as
 * the placeholder. An applied code shows as a chip with a remove button; the server checks every
 * code with checkout's own rules.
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
    }
  }

  // Render logic
  return (
    <div className="flex flex-col gap-2 px-5 pt-4">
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
      ) : (
        <form className="flex gap-2" onSubmit={handleSubmit}>
          <input
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder={linkText || copy.codePlaceholder}
            aria-label={copy.codePlaceholder}
            autoCapitalize="characters"
            className="m-0! h-10! min-w-0 flex-1 rounded-(--cu-btn-radius)! border! border-solid! border-(--cu-line)! bg-(--cu-bg)! px-3! text-[0.8125rem]! text-(--cu-ink)! shadow-none! placeholder:text-(--cu-muted)"
          />
          <button
            type="submit"
            className={`${SMALL_BUTTON} h-10! px-5!`}
            disabled={busy || pending}
          >
            {copy.apply}
          </button>
        </form>
      )}
      {error ? <p className="m-0 text-[0.75rem] text-(--cu-muted)">{error}</p> : null}
      {rejected && !code ? (
        <p className="m-0 text-[0.75rem] text-(--cu-muted)">{copy.codeDropped}</p>
      ) : null}
    </div>
  )
}
