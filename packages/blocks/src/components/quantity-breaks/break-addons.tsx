'use client'

import { quantityBreaksContent as copy } from '../../data/quantity-breaks'
import { CARD } from './break-styles'
import type { AddonView } from './use-break-extras'

type BreakAddonsProps = {
  addons: AddonView[]
  title: string
  line: string
  tag: string
  onToggle: (variantId: string) => void
}

/**
 * The paid add-ons under the tiers (Figma "Quantity breaks · phase 2"): one tick box each, never
 * ticked when the page opens (owner, 23 Dec 2026), with the deal price and the usual one struck
 * through. They go in the cart beside the tier and never count toward it.
 */
export default function BreakAddons({ addons, title, line, tag, onToggle }: BreakAddonsProps) {
  // Render logic
  return (
    <fieldset className="m-0! flex flex-col gap-2 border-0! p-0!">
      <legend className="sr-only">{copy.addon.legend}</legend>
      {addons.map((a) => (
        <div
          key={a.variantId}
          className={`${CARD.box} border border-dashed border-(--qb-muted) ${a.ticked ? CARD.picked : ''} has-[input:focus-visible]:outline-2 has-[input:focus-visible]:outline-offset-2 has-[input:focus-visible]:outline-(--qb-accent)`}
          data-picked={a.ticked || undefined}
        >
          {tag ? <span className={`${CARD.badge} right-auto! left-3 uppercase`}>{tag}</span> : null}
          <label className={`${CARD.row} cursor-pointer`}>
            <input
              type="checkbox"
              checked={a.ticked}
              onChange={() => onToggle(a.variantId)}
              className="size-5! shrink-0 cursor-pointer accent-(--qb-accent)"
            />
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="text-[0.875rem] leading-snug font-semibold">
                {addons.length === 1 && title ? title : copy.addon.title(a.title)}
              </span>
              {line ? <span className={CARD.sub}>{line}</span> : null}
            </span>
            <span className="flex shrink-0 flex-col items-end">
              <span className="text-[0.875rem] leading-snug font-bold tabular-nums">{a.price}</span>
              {a.was ? (
                <s className={CARD.was}>
                  <span className="sr-only">{copy.wasPrice} </span>
                  {a.was}
                </s>
              ) : null}
            </span>
          </label>
        </div>
      ))}
    </fieldset>
  )
}
