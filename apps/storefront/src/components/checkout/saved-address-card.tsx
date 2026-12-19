'use client'

import type { SavedAddress } from '@commerce/core'
import { useEffect, useRef, useState } from 'react'
import CheckoutIcon from '@/components/checkout/checkout-icon'
import RadioDot from '@/components/checkout/radio-dot'
import { checkoutContent as content } from '@/data/checkout'
import { INDIAN_STATES } from '@/data/indian-states'
import { CK_LINK, CK_PICKED, CK_UNPICKED } from '@/lib/checkout-classes'
import { displayPhone } from '@/lib/display-phone'

type SavedAddressCardProps = {
  address: SavedAddress
  checked: boolean
  /** The courier's word on the picked address ("Delivers to 302001"), or null. */
  status: { text: string; ok: boolean } | null
  /** Saving or deleting is in flight: the buttons wait. */
  busy: boolean
  onSelect: () => void
  onEdit: () => void
  /** Left out when there is nothing to delete (the last order's address). */
  onDelete?: (() => void) | undefined
}

const book = content.addressBook
const ICON_BUTTON =
  'flex size-10 cursor-pointer items-center justify-center rounded-ck bg-transparent! p-0! text-ck-muted outline-none transition-colors duration-150 hover:bg-ck-soft! hover:text-ck-ink focus-visible:[box-shadow:0_0_0_3px_var(--ck-ring)] disabled:cursor-not-allowed disabled:opacity-50 motion-reduce:transition-none'

const stateName = (code: string): string => INDIAN_STATES.find(([c]) => c === code)?.[1] ?? code

/** "14 Rajpath Colony, C-Scheme, Jaipur, Rajasthan 302001" on one line. */
const oneLine = (a: SavedAddress): string =>
  [a.line1, a.line2, a.city, `${stateName(a.stateCode)} ${a.pincode}`].filter(Boolean).join(', ')

/**
 * One saved address as a radio card: name and its Home/Office tag, the address, the number,
 * and on the picked card whether the courier delivers there. Edit and Delete sit beside the
 * card's label (never inside it), so pressing them does not pick the card; Delete asks first.
 */
export default function SavedAddressCard({
  address,
  checked,
  status,
  busy,
  onSelect,
  onEdit,
  onDelete,
}: SavedAddressCardProps) {
  // Hooks
  const [confirming, setConfirming] = useState(false)
  const confirmRef = useRef<HTMLButtonElement>(null)

  // The trash button is gone once asked: focus moves to the answer.
  useEffect(() => {
    if (confirming) confirmRef.current?.focus()
  }, [confirming])

  // Event handlers
  const handleDelete = () => {
    setConfirming(false)
    onDelete?.()
  }

  // Render logic
  const tag = address.label ? book.tags[address.label] : null

  return (
    <div
      className={`relative rounded-ck border transition-[border-color,background-color,box-shadow] duration-150 ease-out has-[:focus-visible]:[box-shadow:0_0_0_3px_var(--ck-ring)] motion-reduce:transition-none ${checked ? CK_PICKED : CK_UNPICKED}`}
    >
      <label className="flex cursor-pointer items-start gap-3.5 p-[1.125rem] pe-26">
        <input
          type="radio"
          name="saved-address"
          value={address.id}
          checked={checked}
          onChange={onSelect}
          className="peer sr-only"
        />
        <span className="mt-0.5">
          <RadioDot checked={checked} />
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="flex flex-wrap items-center gap-2">
            <span className="text-[0.9375rem] leading-[1.375rem] font-semibold text-ck-ink">
              {address.name}
            </span>
            {tag ? (
              <span className="flex h-6 items-center rounded-[0.375rem] bg-ck-accent-lift px-2 text-[0.75rem] font-semibold text-ck-accent-ink uppercase">
                {tag}
              </span>
            ) : null}
          </span>
          <span className="text-[0.875rem] leading-5 text-ck-muted [overflow-wrap:anywhere]">
            {oneLine(address)}
          </span>
          <span className="text-[0.8125rem] text-ck-faint tabular-nums">
            {displayPhone(`+91${address.phone}`)}
          </span>
          {checked && status ? (
            <span
              role="status"
              className={`mt-1 flex items-center gap-1.5 text-[0.8125rem] font-medium transition-[opacity,translate] duration-200 ease-out starting:translate-y-1 starting:opacity-0 motion-reduce:starting:translate-y-0 ${status.ok ? 'text-ck-success' : 'text-ck-danger'}`}
            >
              <CheckoutIcon name={status.ok ? 'check' : 'alert'} className="size-3.5" />
              {status.text}
            </span>
          ) : null}
        </span>
      </label>
      {confirming ? (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-ck-line px-4 py-3 text-[0.8125rem]">
          <span className="text-ck-ink">{book.confirmRemove}</span>
          <button
            ref={confirmRef}
            type="button"
            onClick={handleDelete}
            disabled={busy}
            className={`${CK_LINK} text-ck-danger!`}
          >
            {book.confirmYes}
          </button>
          <button type="button" onClick={() => setConfirming(false)} className={CK_LINK}>
            {book.confirmNo}
          </button>
        </div>
      ) : null}
      <div className="absolute top-3.5 right-3.5 flex items-center">
        <button
          type="button"
          onClick={onEdit}
          disabled={busy}
          aria-label={book.edit(address.name)}
          title={book.edit(address.name)}
          className={ICON_BUTTON}
        >
          <CheckoutIcon name="edit" className="size-[1.125rem]" />
        </button>
        {onDelete ? (
          <button
            type="button"
            onClick={() => setConfirming(true)}
            disabled={busy || confirming}
            aria-label={book.remove(address.name)}
            title={book.remove(address.name)}
            className={ICON_BUTTON}
          >
            <CheckoutIcon name="trash" className="size-[1.125rem]" />
          </button>
        ) : null}
      </div>
    </div>
  )
}
