'use client'

import type { SwapVariant } from '@commerce/core'
import Link from 'next/link'
import { aftercareContent } from '@/data/aftercare'
import { ACCOUNT_CARD, ACCOUNT_CARD_TITLE, ACCOUNT_LINK } from '@/lib/account-classes'
import { CK_LABEL } from '@/lib/checkout-classes'
import { swapButtons } from '@/lib/swap-choice'

type SwapPickerProps = {
  /** Option names in order: ["Size", "Colour"]. */
  options: string[]
  variants: SwapVariant[]
  /** One picked value per option. */
  picked: string[]
  /** Variants that went while the shopper was choosing. */
  gone: ReadonlySet<string>
  disabled: boolean
  productHref: string | null
  onPick: (picked: string[]) => void
}

const copy = aftercareContent.exchange
const BUTTON =
  'flex min-h-11 min-w-14 items-center justify-center rounded-ck! border! px-3 text-[0.9375rem]! outline-none touch-manipulation transition-colors duration-150 focus-visible:[box-shadow:0_0_0_3px_var(--ck-ring)] motion-reduce:transition-none'

/** Size and colour buttons: the one the shopper has and the sold-out ones are struck through. */
export default function SwapPicker({
  options,
  variants,
  picked,
  gone,
  disabled,
  productHref,
  onPick,
}: SwapPickerProps) {
  // Render logic
  const groups = (options.length > 0 ? options : ['']).map((name, index) => ({
    name,
    index,
    buttons: swapButtons(variants, picked, index, gone),
  }))
  const size = options.some((o) => /size/i.test(o))

  return (
    <section className={ACCOUNT_CARD} aria-labelledby="swap-title">
      <h2 id="swap-title" className={ACCOUNT_CARD_TITLE}>
        {size ? copy.chooseSize : copy.chooseOther}
      </h2>
      {groups.map(({ name, index, buttons }) => {
        const have = buttons.find((b) => b.current)?.value
        const out = buttons.filter((b) => b.gone).map((b) => b.value)
        return (
          <fieldset key={name || index} className="flex flex-col gap-2" disabled={disabled}>
            <legend className={`${CK_LABEL} mb-2! ${groups.length === 1 ? 'sr-only' : ''}`}>
              {name || copy.chooseOther}
            </legend>
            <div className="grid grid-cols-[repeat(auto-fill,minmax(3.75rem,1fr))] gap-2">
              {buttons.map((b) => {
                const off = b.current || b.gone
                // Struck through, but still a way to another option's value while that has stock.
                const dead =
                  off &&
                  !variants.some((v) => v.values[index] === b.value && !v.soldOut && !v.current)
                return (
                  <button
                    key={b.value}
                    type="button"
                    aria-pressed={b.picked}
                    disabled={dead}
                    onClick={() => onPick(picked.map((p, i) => (i === index ? b.value : p)))}
                    className={`${BUTTON} ${b.value.length > 5 ? 'col-span-2' : ''} ${
                      b.picked
                        ? 'border-ck-ink! bg-ck-bg! font-medium! text-ck-ink! [box-shadow:inset_0_0_0_1px_var(--ck-ink)]'
                        : 'border-ck-line! bg-ck-soft! text-ck-ink!'
                    } ${off ? 'text-ck-muted! line-through' : ''}`}
                  >
                    {b.value}
                    {b.gone ? <span className="sr-only"> ({copy.goneMark})</span> : null}
                  </button>
                )
              })}
            </div>
            {have || out.length > 0 ? (
              <p className="text-[0.8125rem] text-ck-muted">
                {[have ? copy.have(have) : '', out.length > 0 ? copy.gone(out) : '']
                  .filter(Boolean)
                  .join(' ')}
              </p>
            ) : null}
          </fieldset>
        )
      })}
      {productHref ? (
        <Link href={productHref} className={`${ACCOUNT_LINK} self-start underline!`}>
          {copy.productPage}
        </Link>
      ) : null}
    </section>
  )
}
