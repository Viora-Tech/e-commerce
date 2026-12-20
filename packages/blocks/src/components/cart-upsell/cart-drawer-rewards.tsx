'use client'

import type { ReactNode } from 'react'
import { cartUpsellDrawerContent as copy } from '../../data/cart-upsell-drawer'
import { useFormatPaise } from '../../money-format'
import Icon, { type IconName } from '../icon'
import { ERROR_TEXT, MUTED_TEXT, SMALL_BUTTON } from './cart-upsell-styles'
import type { DrawerRefusal, DrawerRewards, DrawerTier } from './cart-upsell-types'

type CartDrawerRewardsProps = {
  rewards: DrawerRewards
  pending: boolean
  onAdd: (variantId: string) => void
  /** The last add the cart refused: its reason shows by the button pressed. */
  refused?: DrawerRefusal | null | undefined
}

const ICON: Record<DrawerTier['kind'], IconName> = {
  free_shipping: 'shipping',
  percent: 'tag',
  fixed: 'tag',
  gift: 'gift',
}

/** `{remaining}` in bold (Upcart's "You're **₹41** away…") and `{reward}` filled in. */
function fill(template: string, remaining: string, reward: string): ReactNode[] {
  const [before = '', ...rest] = template.replaceAll('{reward}', reward).split('{remaining}')
  if (rest.length === 0) return [before]
  return [before, <strong key="remaining">{remaining}</strong>, rest.join(remaining)]
}

/**
 * The rewards bar: one line saying what the next reward needs (or that every reward is
 * unlocked), the bar with a milestone per tier and its label under it, and "Add your gift"
 * once a gift tier is reached. Reached and applied come from the server, measured the way
 * checkout measures the goal.
 */
export default function CartDrawerRewards({
  rewards,
  pending,
  onAdd,
  refused,
}: CartDrawerRewardsProps) {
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
    : rewards.doneText
      ? [rewards.doneText]
      : lastReached
        ? fill(lastReached.afterText, '', lastReached.label)
        : []
  const giftToAdd = rewards.tiers.find(
    (t) => t.kind === 'gift' && t.reached && !t.superseded && !t.giftInCart,
  )
  const outdone = rewards.tiers.find(
    (t) => t.reached && !t.applied && !t.superseded && t.kind !== 'gift',
  )

  return (
    <div className="flex flex-col gap-2 border-b border-(--cu-line) px-4 pt-3 pb-1">
      <p className="m-0 text-center text-[0.8125rem] leading-snug text-(--cu-ink) [&_strong]:font-bold">
        {message}
      </p>
      <div className="relative mx-2 pt-[0.5625rem] pb-6">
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
            className={`absolute top-0 flex flex-col gap-1 ${
              t.positionPercent >= 100
                ? '-translate-x-full items-end'
                : t.positionPercent < 12
                  ? '-translate-x-3 items-start'
                  : '-translate-x-1/2 items-center'
            }`}
            style={{ left: `${t.positionPercent}%` }}
          >
            <span
              className={`flex size-6 items-center justify-center rounded-full border-2 border-(--cu-bg) ${
                t.reached ? 'bg-(--cu-bar) text-(--cu-bg)' : 'bg-(--cu-muted) text-(--cu-bg)'
              }`}
            >
              <Icon name={ICON[t.kind]} size={12} />
            </span>
            <span className="max-w-24 truncate text-[0.625rem] leading-none text-(--cu-ink)">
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
      {refused && refused.variantId === giftToAdd?.giftVariantId ? (
        <p className={`${ERROR_TEXT} text-center`} role="alert">
          {refused.text}
        </p>
      ) : null}
      {outdone ? <p className={`${MUTED_TEXT} m-0 text-center`}>{copy.betterOffer}</p> : null}
    </div>
  )
}
