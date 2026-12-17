'use client'

import type { SavedAddress } from '@commerce/core'
import Link from 'next/link'
import { useState } from 'react'
import { aftercareContent } from '@/data/aftercare'
import { INDIAN_STATES } from '@/data/indian-states'
import { ACCOUNT_CARD, ACCOUNT_CARD_TITLE, ACCOUNT_LINK } from '@/lib/account-classes'
import ChoiceRow from './choice-row'

export type SendBack = { pickup: 'courier' | 'customer'; addressId: string | null }
export type OrderAddress = Pick<
  SavedAddress,
  'name' | 'line1' | 'line2' | 'city' | 'stateCode' | 'pincode' | 'phone'
>

type SendBackFieldsProps = {
  /** The order's own address; the parcel goes there unless another is picked. */
  original: OrderAddress | null
  saved: SavedAddress[]
  value: SendBack
  disabled: boolean
  /** "Pick up and deliver here", or "Pick up from here" on a claim. */
  addressTitle?: string
  onChange: (value: SendBack) => void
}

const copy = aftercareContent

const stateName = (code: string) => INDIAN_STATES.find(([c]) => c === code)?.[1] ?? code
const oneLine = (a: OrderAddress) =>
  [a.line1, a.line2, `${a.city}, ${stateName(a.stateCode)} ${a.pincode}`].filter(Boolean).join(', ')

/** Where the parcel is picked up (and the new item delivered), and how it goes back. */
export default function SendBackFields({
  original,
  saved,
  value,
  disabled,
  addressTitle = copy.address.title,
  onChange,
}: SendBackFieldsProps) {
  // Hooks
  const [choosing, setChoosing] = useState(false)

  // Render logic
  const shown = saved.find((a) => a.id === value.addressId) ?? original

  return (
    <>
      <section className={ACCOUNT_CARD} aria-labelledby="send-back-address">
        <h2 id="send-back-address" className={ACCOUNT_CARD_TITLE}>
          {addressTitle}
        </h2>
        {choosing || !shown ? (
          <div className="flex flex-col gap-2">
            {original ? (
              <ChoiceRow
                name="address"
                label={copy.address.original}
                hint={oneLine(original)}
                checked={value.addressId === null}
                disabled={disabled}
                onPick={() => onChange({ ...value, addressId: null })}
              />
            ) : null}
            {saved.map((a) => (
              <ChoiceRow
                key={a.id}
                name="address"
                label={a.name}
                hint={oneLine(a)}
                checked={value.addressId === a.id}
                disabled={disabled}
                onPick={() => onChange({ ...value, addressId: a.id })}
              />
            ))}
            <Link href="/account/addresses" className={`${ACCOUNT_LINK} self-start underline!`}>
              {copy.address.add}
            </Link>
          </div>
        ) : (
          <>
            <address className="text-[0.9375rem] leading-relaxed text-ck-muted not-italic">
              {shown.name}
              <br />
              {[shown.line1, shown.line2].filter(Boolean).join(', ')}
              <br />
              {shown.city}, {stateName(shown.stateCode)} {shown.pincode}
              <br />
              {shown.phone}
            </address>
            <button
              type="button"
              disabled={disabled}
              onClick={() => setChoosing(true)}
              className={`${ACCOUNT_LINK} -my-2 self-start underline!`}
            >
              {copy.address.change}
            </button>
          </>
        )}
      </section>
      <fieldset className={ACCOUNT_CARD}>
        <legend className="sr-only">{copy.pickup.title}</legend>
        <p className={ACCOUNT_CARD_TITLE} aria-hidden="true">
          {copy.pickup.title}
        </p>
        <div className="flex flex-col gap-2">
          <ChoiceRow
            name="pickup"
            label={copy.pickup.courier}
            hint={copy.pickup.courierHint}
            checked={value.pickup === 'courier'}
            disabled={disabled}
            onPick={() => onChange({ ...value, pickup: 'courier' })}
          />
          <ChoiceRow
            name="pickup"
            label={copy.pickup.self}
            hint={copy.pickup.selfHint}
            checked={value.pickup === 'customer'}
            disabled={disabled}
            onPick={() => onChange({ ...value, pickup: 'customer' })}
          />
        </div>
      </fieldset>
    </>
  )
}
