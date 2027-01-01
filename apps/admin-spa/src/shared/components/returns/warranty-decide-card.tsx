'use client'

import { parseRupees } from '@commerce/money'
import {
  ArrowLeftRight,
  CancelCircle,
  CheckIcon,
  Gift,
  type IconComponent,
  RotateCcw,
  Settings,
  Truck,
} from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { Field, FieldLabel } from '@commerce/ui/shadcn/field'
import { useState } from 'react'
import MoneyInput from '@/components/fields/money-input'
import ChoiceCard from '@/components/layout/choice-card'
import DataCard from '@/components/layout/data-card'
import { exchangeDetailContent } from '@/data/aftercare'
import { warrantyDetailContent } from '@/data/warranty-claims'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import type { AftercareCardProps, WarrantySide } from './aftercare-types'
import RejectDialog from './reject-dialog'
import ReturnResolveCard from './return-resolve-card'
import SendBackDialog from './send-back-dialog'
import { useReturnAction } from './use-return-action'

type WarrantyDecideCardProps = AftercareCardProps & { warranty: WarrantySide }

type Choice = 'replace' | 'repair' | 'credit' | 'refund' | 'back' | 'decline'
type Option = { key: Choice; icon: IconComponent; label: string; hint: string; off?: boolean }

/** The choices each test result leads to, the usual one first. */
const CHOICES: Record<'fault' | 'no_fault' | 'not_covered', readonly Choice[]> = {
  fault: ['replace', 'repair', 'credit', 'refund', 'decline'],
  no_fault: ['back', 'replace', 'decline'],
  not_covered: ['repair', 'back', 'decline'],
}

const firstChoice = (result: keyof typeof CHOICES, canReplace: boolean): Choice =>
  result === 'fault' && !canReplace ? 'repair' : (CHOICES[result][0] ?? 'back')

/** After the test: what the customer gets. The money choices open the shared refund form. */
export default function WarrantyDecideCard({
  detail: r,
  more,
  warranty,
  onChanged,
}: WarrantyDecideCardProps) {
  // Hooks
  const { decide: copy } = useCopy(warrantyDetailContent)
  const exchangeCopy = useCopy(exchangeDetailContent)
  const fmt = useFormat()
  const [choice, setChoice] = useState<Choice>(() =>
    firstChoice(r.testResult ?? 'fault', warranty.canReplace),
  )
  const [price, setPrice] = useState('')
  const [dialog, setDialog] = useState<'decline' | 'back' | null>(null)
  const { busy, act } = useReturnAction(onChanged)

  // Event handlers
  const handleConfirm = () => {
    if (choice === 'decline' || choice === 'back') {
      setDialog(choice)
      return
    }
    void act(async () => {
      if (choice === 'replace') {
        const made = await api.aftercare.sendNewItem({ id: r.id })
        return exchangeCopy.send.done(made.orderNumber)
      }
      await api.aftercare.repair({ id: r.id, pricePaise: pricePaise ?? 0 })
      return copy.repairStarted
    })
  }
  const handleDone = () => {
    setDialog(null)
    onChanged()
  }

  // Render logic
  const result = r.testResult ?? 'fault'
  const paid = result === 'not_covered'
  const pricePaise = paid ? parseRupees(price) : 0
  const worth = fmt.money(r.suggestedRefundPaise ?? 0)
  const options: Record<Choice, Option> = {
    replace: {
      key: 'replace',
      icon: ArrowLeftRight,
      label: result === 'fault' ? copy.replace : copy.replaceAnyway,
      hint: warranty.canReplace
        ? copy.replaceHint(
            warranty.free === null ? '' : copy.inStock(warranty.free),
            r.order.number,
          )
        : copy.soldOut,
      off: !warranty.canReplace,
    },
    repair: {
      key: 'repair',
      icon: Settings,
      label: paid ? copy.repairPaid : copy.repair,
      hint: paid ? copy.repairPaidHint : copy.repairHint,
    },
    credit: {
      key: 'credit',
      icon: Gift,
      label: copy.credit,
      hint: more.gst?.old.creditNotePassed ? copy.creditPassed(worth) : copy.creditHint(worth),
    },
    refund: { key: 'refund', icon: RotateCcw, label: copy.refund, hint: copy.refundHint(worth) },
    back: { key: 'back', icon: Truck, label: copy.back, hint: copy.backHint },
    decline: { key: 'decline', icon: CancelCircle, label: copy.decline, hint: copy.declineHint },
  }
  // Settled with a new order that was cancelled since: only another new order can follow.
  const shown: readonly Choice[] =
    r.status === 'resolved'
      ? ['replace']
      : CHOICES[result].filter((k) => k !== 'refund' || r.refundablePaise > 0)
  const money = choice === 'credit' || choice === 'refund'
  const label = choice === 'repair' && paid ? copy.buttons.repairPaid : copy.buttons[choice]

  return (
    <>
      <DataCard
        title={copy.title}
        className="border-ink-strong"
        bodyClassName="flex flex-col gap-2.5"
      >
        {shown.map((key) => {
          const o = options[key]
          return (
            <ChoiceCard
              key={key}
              layout="row"
              showCheck
              tone={key === 'decline' ? 'danger' : 'default'}
              icon={o.icon}
              label={o.label}
              description={o.hint}
              selected={choice === key}
              disabled={o.off ?? false}
              onSelect={() => setChoice(key)}
            />
          )
        })}
        {choice === 'repair' && paid ? (
          <Field className="max-w-48 pt-1.5">
            <FieldLabel htmlFor="repair-price">{copy.price}</FieldLabel>
            <MoneyInput id="repair-price" value={price} onChange={setPrice} />
          </Field>
        ) : null}
        {money ? null : (
          <div className="flex justify-end pt-1.5">
            <Button
              variant={choice === 'decline' ? 'destructive' : 'default'}
              loading={busy}
              disabled={
                (choice === 'replace' && !warranty.canReplace) ||
                (choice === 'repair' && paid && !pricePaise)
              }
              onClick={handleConfirm}
            >
              <CheckIcon aria-hidden="true" />
              {label}
            </Button>
          </div>
        )}
      </DataCard>
      {money ? (
        <ReturnResolveCard
          key={choice}
          detail={r}
          outcomes={[choice]}
          title={options[choice].label}
          onChanged={onChanged}
        />
      ) : null}
      <RejectDialog
        returnId={r.id}
        words={{
          title: exchangeCopy.reject.claimTitle,
          confirm: exchangeCopy.reject.claimConfirm,
          placeholder: exchangeCopy.reject.placeholder,
        }}
        open={dialog === 'decline'}
        onClose={() => setDialog(null)}
        onDone={handleDone}
      />
      <SendBackDialog
        returnId={r.id}
        open={dialog === 'back'}
        onClose={() => setDialog(null)}
        onDone={handleDone}
      />
    </>
  )
}
