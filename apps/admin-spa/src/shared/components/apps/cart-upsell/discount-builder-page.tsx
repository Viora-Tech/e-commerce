'use client'

import {
  type AppDiscountForm,
  AppDiscountFormSchema,
  type AppDiscountReward,
  type AppDiscountTrigger,
  MAX_APP_TRIGGERS,
} from '@commerce/core/cart-upsell'
import { Plus } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { type ReactNode, useState } from 'react'
import { toast } from 'sonner'
import type { AppPageProps } from '@/apps/registry'
import LoadFailedState from '@/components/apps/shared/load-failed-state'
import PageHeader from '@/components/layout/page-header'
import SectionPageSkeleton from '@/components/layout/section-page-skeleton'
import { cartUpsellDiscountsContent } from '@/data/cart-upsell-discounts'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { useLoad } from '@/hooks/use-load'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import { useRouter } from '@/lib/navigation'
import { rewardText, triggerText } from './discount-describe'
import DiscountOverallCard from './discount-overall-card'
import RewardPickerDialog from './reward-picker-dialog'
import TriggerPickerDialog from './trigger-picker-dialog'

type Draft = Omit<AppDiscountForm, 'reward'> & { reward: AppDiscountReward | null }

const LIST = '/apps/cart-upsell/discounts'
/** The discount's id from the path; null for `discounts/new`. */
const idOf = (params: Record<string, string>): string | null =>
  params.id && params.id !== 'new' ? params.id : null

/** Upcart's two trigger slots. */
const SLOTS = ['first', 'second'] as const
const EMPTY: Draft = { title: '', code: '', triggers: [], reward: null }

/**
 * Upcart's Create discount (`discounts/new`) and edit (`discounts/<id>`): Overall (title and
 * code), Triggers (up to two, each picked from a list then set), Reward (one), with Publish &
 * exit and Save draft at the top. Saved as one of our engine's discounts, owned by the app.
 */
export default function CartUpsellDiscountBuilderPage({ params }: AppPageProps) {
  // Hooks
  const { builder: copy } = useCopy(cartUpsellDiscountsContent)
  const state = useLoad(
    () =>
      idOf(params) ? api.cartUpsell.discount({ id: params.id as string }) : Promise.resolve(null),
    [params.id],
  )

  // Early returns
  if (state.failed) {
    return (
      <div className="mx-auto flex w-full max-w-[60rem] flex-col gap-6">
        <PageHeader title={copy.editTitle} back={{ label: copy.back, href: LIST }} />
        <LoadFailedState
          size="page"
          heading={copy.notFound}
          failed={state.failed}
          onRetry={state.retry}
        />
      </div>
    )
  }
  if (idOf(params) && !state.data) return <SectionPageSkeleton cards={3} title={copy.editTitle} />

  // Render logic
  return (
    <Builder key={idOf(params) ?? 'new'} id={idOf(params)} initial={state.data?.form ?? EMPTY} />
  )
}

/** The builder's form, once the discount (if any) has loaded. */
function Builder({ id, initial }: { id: string | null; initial: Draft }) {
  // Hooks
  const copy = useCopy(cartUpsellDiscountsContent)
  const f = useFormat()
  const router = useRouter()
  const [draft, setDraft] = useState<Draft>(initial)
  const [picking, setPicking] = useState<{ kind: 'trigger'; index: number } | 'reward' | null>(null)
  const [busy, setBusy] = useState(false)

  // Event handlers
  const handleSave = async (publish: boolean) => {
    const parsed = AppDiscountFormSchema.safeParse(draft)
    if (!parsed.success) return
    setBusy(true)
    try {
      await api.cartUpsell.saveDiscount({ ...(id ? { id } : {}), form: parsed.data, publish })
      toast.success(publish ? copy.done.published : copy.done.saved)
      router.push(LIST)
    } catch (err) {
      toast.error(errorText(err, copy.failed))
    } finally {
      setBusy(false)
    }
  }

  const handleTrigger = (index: number, t: AppDiscountTrigger) => {
    const triggers = [...draft.triggers]
    triggers[index] = t
    setDraft({ ...draft, triggers })
    setPicking(null)
  }

  const handleRemoveTrigger = (index: number) =>
    setDraft({ ...draft, triggers: draft.triggers.filter((_, i) => i !== index) })

  // Render logic
  const b = copy.builder
  const valid = AppDiscountFormSchema.safeParse(draft)
  const issue = valid.success
    ? null
    : (valid.error.issues.find((i) => i.path[0] !== 'title')?.message ?? null)
  const slots = Math.min(draft.triggers.length + 1, MAX_APP_TRIGGERS)
  return (
    <div className="mx-auto flex w-full max-w-[60rem] flex-col gap-8">
      <PageHeader
        title={id ? b.editTitle : b.createTitle}
        back={{ label: b.back, href: LIST }}
        actions={
          <>
            <Button
              variant="outline"
              disabled={!valid.success || busy}
              onClick={() => handleSave(true)}
            >
              {b.publish}
            </Button>
            <Button disabled={!valid.success || busy} onClick={() => handleSave(false)}>
              {b.saveDraft}
            </Button>
          </>
        }
      />
      <FormRow title={b.overall} help={b.overallHelp}>
        <DiscountOverallCard
          title={draft.title}
          code={draft.code}
          onChange={(patch) => setDraft({ ...draft, ...patch })}
        />
      </FormRow>
      <FormRow
        title={`${b.triggers} ${b.triggersCount(draft.triggers.length, MAX_APP_TRIGGERS)}`}
        help={b.triggersHelp}
      >
        <div className="flex flex-col divide-y divide-line rounded-xl border border-line bg-card">
          {SLOTS.slice(0, slots).map((slot, i) => {
            const t = draft.triggers[i]
            return t ? (
              <PickedRow
                key={slot}
                text={triggerText(t, copy.describe, f)}
                change={b.change}
                remove={b.remove}
                onChange={() => setPicking({ kind: 'trigger', index: i })}
                onRemove={() => handleRemoveTrigger(i)}
              />
            ) : (
              <div key={slot} className="flex justify-center p-3">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setPicking({ kind: 'trigger', index: i })}
                >
                  <Plus aria-hidden />
                  {b.addTrigger}
                </Button>
              </div>
            )
          })}
        </div>
      </FormRow>
      <FormRow title={b.reward} help={b.rewardHelp}>
        <div className="rounded-xl border border-line bg-card">
          {draft.reward ? (
            <PickedRow
              text={rewardText(draft.reward, copy.describe, f)}
              change={b.change}
              remove={b.remove}
              onChange={() => setPicking('reward')}
              onRemove={() => setDraft({ ...draft, reward: null })}
            />
          ) : (
            <div className="flex justify-center p-3">
              <Button variant="outline" size="sm" onClick={() => setPicking('reward')}>
                <Plus aria-hidden />
                {b.addReward}
              </Button>
            </div>
          )}
        </div>
        {issue && draft.reward && draft.triggers.length ? (
          <p className="text-caption text-danger">{issue}</p>
        ) : null}
      </FormRow>
      {picking && picking !== 'reward' ? (
        <TriggerPickerDialog
          initial={draft.triggers[picking.index] ?? null}
          others={draft.triggers.filter((_, i) => i !== picking.index)}
          onClose={() => setPicking(null)}
          onConfirm={(t) => handleTrigger(picking.index, t)}
        />
      ) : null}
      {picking === 'reward' ? (
        <RewardPickerDialog
          initial={draft.reward}
          onClose={() => setPicking(null)}
          onConfirm={(reward) => {
            setDraft({ ...draft, reward })
            setPicking(null)
          }}
        />
      ) : null}
    </div>
  )
}

/** Upcart's form row: the label and its help on the left, the card on the right. */
function FormRow({ title, help, children }: { title: string; help: string; children: ReactNode }) {
  return (
    <div className="grid gap-3 md:grid-cols-[16rem_minmax(0,1fr)] md:gap-8">
      <div className="flex flex-col gap-1">
        <h2 className="text-body-strong">{title}</h2>
        <p className="text-caption text-muted-foreground">{help}</p>
      </div>
      <div className="flex flex-col gap-2">{children}</div>
    </div>
  )
}

/** A picked trigger or reward: its words, Change and Remove. */
function PickedRow(props: {
  text: string
  change: string
  remove: string
  onChange: () => void
  onRemove: () => void
}) {
  return (
    <div className="flex items-center gap-2 p-3">
      <p className="min-w-0 flex-1 truncate text-body">{props.text}</p>
      <Button variant="ghost" size="sm" onClick={props.onChange}>
        {props.change}
      </Button>
      <Button variant="ghost" size="sm" className="text-danger" onClick={props.onRemove}>
        {props.remove}
      </Button>
    </div>
  )
}
