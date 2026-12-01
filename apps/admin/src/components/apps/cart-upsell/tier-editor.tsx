'use client'

import type { CartRewards, CartRewardTier } from '@commerce/core/cart-upsell'
import { Trash2 } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { Input } from '@commerce/ui/shadcn/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@commerce/ui/shadcn/select'
import { Tooltip, TooltipContent, TooltipTrigger } from '@commerce/ui/shadcn/tooltip'
import AppliesToPicker from '@/components/discounts/applies-to-picker'
import MoneyInput from '@/components/fields/money-input'
import StatusChip from '@/components/layout/status-chip'
import { cartUpsellContent } from '@/data/cart-upsell'
import { useCopy } from '@/hooks/use-copy'
import { useLoad } from '@/hooks/use-load'
import { api } from '@/lib/api-client'
import EditorField from './editor-field'
import { paiseToRupees, rupeesToPaise } from './editor-state'

type TierEditorProps = {
  index: number
  tier: CartRewardTier
  goal: CartRewards['goal']
  onChange: (tier: CartRewardTier) => void
  onRemove: () => void
}

type Kind = CartRewardTier['reward']['kind']
const KINDS: Kind[] = ['free_shipping', 'percent', 'fixed', 'gift']

/** A new reward of a kind, keeping what it can (a gift waits for its product). */
function rewardOf(kind: Kind, prev: CartRewardTier['reward']): CartRewardTier['reward'] | null {
  if (kind === prev.kind) return prev
  if (kind === 'free_shipping') return { kind }
  if (kind === 'percent') return { kind, value: 1000 }
  if (kind === 'fixed') return { kind, paise: 20_000 }
  return null
}

/** The gift's product id, or empty for any other reward. */
const giftIdOf = (t: CartRewardTier): string => (t.reward.kind === 'gift' ? t.reward.productId : '')

/** One reward tier: its goal, reward, milestone label and the two texts around the goal. */
export default function TierEditor({ index, tier, goal, onChange, onRemove }: TierEditorProps) {
  // Hooks
  const { rewards: copy } = useCopy(cartUpsellContent)
  const gift = useLoad(
    () =>
      giftIdOf(tier)
        ? api.cartUpsell.previewProducts({ ids: [giftIdOf(tier)] })
        : Promise.resolve([]),
    [giftIdOf(tier)],
  )

  // Event handlers
  const handleKind = (kind: Kind | null) => {
    if (kind === null) return
    const next = rewardOf(kind, tier.reward)
    if (next) onChange({ ...tier, reward: next })
    else onChange({ ...tier, reward: { kind: 'gift', productId: '', variantId: '', title: '' } })
  }

  const handleGiftProduct = (ids: string[]) => {
    const productId = ids.at(-1) ?? ''
    onChange({ ...tier, reward: { kind: 'gift', productId, variantId: '', title: '' } })
  }

  // Render logic
  const r = tier.reward
  const product = gift.data?.[0]
  return (
    <div className="flex flex-col gap-3 rounded-lg border border-line bg-card p-3">
      <div className="flex items-center gap-2">
        <p className="whitespace-nowrap text-body-strong">{copy.tier(index + 1)}</p>
        <StatusChip tone={tier.discountId ? 'success' : 'neutral'} className="whitespace-nowrap">
          {tier.discountId ? copy.discountLive : copy.discountNew}
        </StatusChip>
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                variant="ghost"
                size="icon-sm"
                className="ml-auto"
                aria-label={copy.removeTier}
                onClick={onRemove}
              />
            }
          >
            <Trash2 aria-hidden className="size-4" />
          </TooltipTrigger>
          <TooltipContent side="top">{copy.removeTier}</TooltipContent>
        </Tooltip>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <EditorField
          id={`cu-goal-${tier.id}`}
          label={goal === 'amount' ? copy.goalAmount : copy.goalItems}
        >
          {goal === 'amount' ? (
            <MoneyInput
              id={`cu-goal-${tier.id}`}
              value={paiseToRupees(tier.goal)}
              onChange={(v) => onChange({ ...tier, goal: rupeesToPaise(v) ?? tier.goal })}
            />
          ) : (
            <Input
              id={`cu-goal-${tier.id}`}
              type="number"
              min={1}
              max={10_000}
              value={tier.goal}
              onChange={(e) =>
                onChange({ ...tier, goal: Math.max(1, Math.round(Number(e.target.value) || 1)) })
              }
            />
          )}
        </EditorField>
        <EditorField id={`cu-kind-${tier.id}`} label={copy.reward}>
          <Select value={r.kind} onValueChange={handleKind}>
            <SelectTrigger id={`cu-kind-${tier.id}`}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {KINDS.map((k) => (
                <SelectItem key={k} value={k}>
                  {copy.kinds[k]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </EditorField>
      </div>
      {r.kind === 'percent' ? (
        <EditorField id={`cu-pct-${tier.id}`} label={copy.percent}>
          <Input
            id={`cu-pct-${tier.id}`}
            type="number"
            min={1}
            max={100}
            value={r.value / 100}
            onChange={(e) =>
              onChange({
                ...tier,
                reward: {
                  kind: 'percent',
                  value: Math.min(10_000, Math.max(1, Math.round(Number(e.target.value) * 100))),
                },
              })
            }
          />
        </EditorField>
      ) : null}
      {r.kind === 'fixed' ? (
        <EditorField id={`cu-fixed-${tier.id}`} label={copy.fixedAmount}>
          <MoneyInput
            id={`cu-fixed-${tier.id}`}
            value={paiseToRupees(r.paise)}
            onChange={(v) =>
              onChange({ ...tier, reward: { kind: 'fixed', paise: rupeesToPaise(v) ?? r.paise } })
            }
          />
        </EditorField>
      ) : null}
      {r.kind === 'gift' ? (
        <div className="flex flex-col gap-2">
          <p className="text-body">{copy.giftProduct}</p>
          <AppliesToPicker
            kind="products"
            ids={r.productId ? [r.productId] : []}
            onChange={(n) => handleGiftProduct(n.ids)}
          />
          {product && product.variants.length > 0 ? (
            <EditorField id={`cu-giftv-${tier.id}`} label={copy.giftVariant}>
              <Select
                value={r.variantId || null}
                onValueChange={(id) =>
                  id !== null &&
                  onChange({
                    ...tier,
                    reward: { ...r, variantId: id, title: product.title },
                  })
                }
              >
                <SelectTrigger id={`cu-giftv-${tier.id}`}>
                  <SelectValue placeholder={copy.pickGift} />
                </SelectTrigger>
                <SelectContent>
                  {product.variants.map((v) => (
                    <SelectItem key={v.id} value={v.id}>
                      {v.title}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </EditorField>
          ) : (
            <p className="text-caption text-muted-foreground">{copy.pickGift}</p>
          )}
        </div>
      ) : null}
      <EditorField id={`cu-label-${tier.id}`} label={copy.label} help={copy.labelHelp}>
        <Input
          id={`cu-label-${tier.id}`}
          maxLength={40}
          value={tier.label}
          onChange={(e) => onChange({ ...tier, label: e.target.value })}
        />
      </EditorField>
      <EditorField id={`cu-before-${tier.id}`} label={copy.beforeText} help={copy.beforeHelp}>
        <Input
          id={`cu-before-${tier.id}`}
          maxLength={160}
          value={tier.beforeText}
          onChange={(e) => onChange({ ...tier, beforeText: e.target.value })}
        />
      </EditorField>
      <EditorField id={`cu-after-${tier.id}`} label={copy.afterText}>
        <Input
          id={`cu-after-${tier.id}`}
          maxLength={160}
          value={tier.afterText}
          onChange={(e) => onChange({ ...tier, afterText: e.target.value })}
        />
      </EditorField>
    </div>
  )
}
