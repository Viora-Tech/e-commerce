'use client'

import {
  type CartDrawerConfig,
  type CartRewardTier,
  MAX_REWARD_TIERS,
  newTierId,
  REWARD_TEMPLATES,
  type RewardTemplate,
  templateTiers,
} from '@commerce/core/cart-upsell'
import { Button } from '@commerce/ui/shadcn/button'
import { Input } from '@commerce/ui/shadcn/input'
import { ToggleGroup, ToggleGroupItem } from '@commerce/ui/shadcn/toggle-group'
import SwitchRow from '@/components/fields/switch-row'
import { cartUpsellContent } from '@/data/cart-upsell'
import { cartUpsellExtrasContent } from '@/data/cart-upsell-extras'
import { cartUpsellIdeasContent } from '@/data/cart-upsell-ideas'
import { useCopy } from '@/hooks/use-copy'
import EditorField from './editor-field'
import type { ConfigPatch } from './editor-state'
import TierEditor from './tier-editor'

type PanelRewardsProps = {
  config: CartDrawerConfig
  onChange: (patch: ConfigPatch) => void
}

type Rewards = CartDrawerConfig['rewards']

/**
 * The rewards bar: what goals count, quick-start templates, and up to four tiers. Each tier is
 * a real automatic discount once published (made or updated by Publish, never by hand).
 */
export default function PanelRewards({ config, onChange }: PanelRewardsProps) {
  // Hooks
  const { rewards: copy } = useCopy(cartUpsellContent)
  const { stacking } = useCopy(cartUpsellExtrasContent)
  const ideas = useCopy(cartUpsellIdeasContent)

  // Event handlers
  const handleRewards = (patch: Partial<Rewards>) =>
    onChange((c) => ({ ...c, rewards: { ...c.rewards, ...patch } }))

  const handleTiers = (tiers: CartRewardTier[]) =>
    onChange((c) => ({ ...c, rewards: { ...c.rewards, tiers: tiers.slice(0, MAX_REWARD_TIERS) } }))

  const handleTemplate = (t: RewardTemplate) => {
    const added =
      t === 'gift'
        ? [
            {
              ...(templateTiers('free_shipping')[0] as CartRewardTier),
              id: newTierId(),
              goal: 149_900,
              label: copy.kinds.gift,
              reward: { kind: 'gift' as const, productId: '', variantId: '', title: '' },
            },
          ]
        : templateTiers(t)
    handleTiers([...config.rewards.tiers, ...added])
  }

  const handleAdd = () => {
    const top = config.rewards.tiers.reduce((n, t) => Math.max(n, t.goal), 0)
    const goal = config.rewards.goal === 'amount' ? top + 50_000 : top + 1
    handleTiers([
      ...config.rewards.tiers,
      {
        ...(templateTiers('percent')[0] as CartRewardTier),
        id: newTierId(),
        goal,
      },
    ])
  }

  const handleStacking = (v: string[]) => {
    const next = v[0]
    if (next === 'all' || next === 'highest') handleRewards({ stacking: next })
  }

  const handleGoal = (v: string[]) => {
    const g = v[0]
    if (g !== 'amount' && g !== 'quantity') return
    // A goal in paise means nothing as items (and the other way round): start the tiers over.
    handleRewards({
      goal: g,
      tiers: config.rewards.tiers.map((t, i) => ({
        ...t,
        goal: g === 'quantity' ? i + 2 : (i + 1) * 99_900,
      })),
    })
  }

  // Render logic
  const r = config.rewards
  return (
    <div className="flex flex-col gap-4">
      <p className="rounded-md bg-muted px-3 py-2 text-caption text-muted-foreground">
        {copy.intro}
      </p>
      <EditorField id="cu-goal" label={copy.goal} help={copy.goalHelp}>
        <ToggleGroup
          variant="segmented"
          aria-label={copy.goal}
          value={[r.goal]}
          onValueChange={handleGoal}
        >
          <ToggleGroupItem value="amount" className="px-3">
            {copy.amount}
          </ToggleGroupItem>
          <ToggleGroupItem value="quantity" className="px-3">
            {copy.quantity}
          </ToggleGroupItem>
        </ToggleGroup>
      </EditorField>
      <EditorField
        id="cu-stacking"
        label={stacking.label}
        help={r.stacking === 'highest' ? stacking.highestHelp : stacking.allHelp}
      >
        <ToggleGroup
          variant="segmented"
          aria-label={stacking.label}
          value={[r.stacking]}
          onValueChange={handleStacking}
        >
          <ToggleGroupItem value="all" className="px-3">
            {stacking.all}
          </ToggleGroupItem>
          <ToggleGroupItem value="highest" className="px-3">
            {stacking.highest}
          </ToggleGroupItem>
        </ToggleGroup>
      </EditorField>
      <SwitchRow
        label={copy.showOnEmpty}
        checked={r.showOnEmpty}
        onChange={(on) => handleRewards({ showOnEmpty: on })}
      />
      {r.tiers.some((t) => t.reward.kind === 'gift') ? (
        <SwitchRow
          label={ideas.autoGift.label}
          description={ideas.autoGift.help}
          checked={r.autoGift}
          onChange={(on) => handleRewards({ autoGift: on })}
        />
      ) : null}
      <EditorField id="cu-done" label={copy.doneText}>
        <Input
          id="cu-done"
          maxLength={160}
          value={r.doneText}
          onChange={(e) => handleRewards({ doneText: e.target.value })}
        />
      </EditorField>
      {r.tiers.length === 0 ? (
        <section className="flex flex-col gap-2">
          <h3 className="text-body-strong">{copy.quickStart}</h3>
          <div className="grid grid-cols-2 gap-2">
            {REWARD_TEMPLATES.filter((t) => r.goal === 'amount' || t !== 'gift').map((t) => (
              <Button
                key={t}
                variant="outline"
                className="h-auto justify-start py-2.5 text-left"
                onClick={() => handleTemplate(t)}
              >
                {copy.templates[t]}
              </Button>
            ))}
          </div>
        </section>
      ) : null}
      {r.tiers.map((t, i) => (
        <TierEditor
          key={t.id}
          index={i}
          tier={t}
          goal={r.goal}
          onChange={(next) => handleTiers(r.tiers.map((x) => (x.id === t.id ? next : x)))}
          onRemove={() => handleTiers(r.tiers.filter((x) => x.id !== t.id))}
        />
      ))}
      {r.tiers.length > 0 && r.tiers.length < MAX_REWARD_TIERS ? (
        <Button variant="outline" onClick={handleAdd}>
          {copy.addTier}
        </Button>
      ) : null}
      <p className="text-caption text-muted-foreground">{copy.maxTiers}</p>
    </div>
  )
}
