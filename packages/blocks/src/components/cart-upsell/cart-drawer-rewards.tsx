'use client'

import { cartUpsellDrawerContent as copy } from '../../data/cart-upsell-drawer'
import { useFormatPaise } from '../../money-format'
import Icon, { type IconName } from '../icon'
import { MUTED_TEXT, SMALL_BUTTON } from './cart-upsell-styles'
import type { DrawerRewards, DrawerTier } from './cart-upsell-types'

type CartDrawerRewardsProps = {
  rewards: DrawerRewards
  pending: boolean
  onAdd: (variantId: string) => void
}

const ICON: Record<DrawerTier['kind'], IconName> = {
  free_shipping: 'shipping',
  percent: 'bolt',
  fixed: 'bolt',
  gift: 'star',
}

/** `{remaining}` and `{reward}` filled in; `**word**` is kept as plain text. */
function fill(template: string, remaining: string, reward: string): string {
  return template.replaceAll('{remaining}', remaining).replaceAll('{reward}', reward)
}

/**
 * The rewards bar: one line saying what the next reward needs (or that every reward is
 * unlocked), the bar with a milestone per tier and its label under it, and "Add your gift"
 * once a gift tier is reached. Reached and applied come from the server, measured the way
 * checkout measures the goal.
 */
export default function CartDrawerRewards({ rewards, pending, onAdd }: CartDrawerRewardsProps) {
  // Hooks
  const formatPaise = useFormatPaise()

  // Helpers
  const amount = (n: number) => (rewards.goal === 'amount' ? formatPaise(n) : copy.items(n))

  // Render logic
  if (rewards.tiers.length === 0) return null
  const next = rewards.tiers.find((t) => t.id === rewards.nextId) ?? null
  const lastReached = [...rewards.tiers].reverse().find((t) => t.reached) ?? null
  const message = next
    ? fill(next.beforeText, amount(next.remaining), next.label)
    : rewards.doneText || (lastReached ? fill(lastReached.afterText, '', lastReached.label) : '')
  const giftToAdd = rewards.tiers.find(
    (t) => t.kind === 'gift' && t.reached && !t.superseded && !t.giftInCart,
  )
  const outdone = rewards.tiers.find(
    (t) => t.reached && !t.applied && !t.superseded && t.kind !== 'gift',
  )

  return (
    <div className="flex flex-col gap-3 border-b border-(--cu-line) px-5 py-4">
      <p className="m-0 text-center text-[0.875rem] font-medium leading-snug text-(--cu-ink)">
        {message}
      </p>
      <div className="relative pb-6">
        <div
          className="relative h-1.5 w-full overflow-hidden rounded-full bg-(--cu-line)"
          role="progressbar"
          aria-label={copy.rewardsLabel}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(rewards.fillPercent)}
        >
          <span
            className="block h-full rounded-full bg-(--cu-bar) transition-[width] duration-300 ease-out"
            style={{ width: `${rewards.fillPercent}%` }}
          />
        </div>
        {rewards.tiers.map((t) => (
          <div
            key={t.id}
            className={`absolute top-[-0.5625rem] flex flex-col gap-1 ${
              t.positionPercent >= 100
                ? '-translate-x-full items-end'
                : '-translate-x-1/2 items-center'
            }`}
            style={{ left: `${t.positionPercent}%` }}
          >
            <span
              className={`flex size-6 items-center justify-center rounded-full border-2 ${
                t.reached
                  ? 'border-(--cu-bar) bg-(--cu-bar) text-(--cu-bg)'
                  : 'border-(--cu-line) bg-(--cu-bg) text-(--cu-muted)'
              }`}
            >
              <Icon name={t.reached ? 'check' : ICON[t.kind]} size={12} />
            </span>
            <span className="max-w-24 truncate text-[0.6875rem] font-medium leading-none text-(--cu-muted)">
              {t.label}
            </span>
          </div>
        ))}
      </div>
      {giftToAdd?.giftVariantId ? (
        <button
          type="button"
          className={`${SMALL_BUTTON} self-center`}
          disabled={pending}
          onClick={() => onAdd(giftToAdd.giftVariantId as string)}
        >
          {copy.addGift}
        </button>
      ) : null}
      {outdone ? <p className={`${MUTED_TEXT} m-0 text-center`}>{copy.betterOffer}</p> : null}
    </div>
  )
}
