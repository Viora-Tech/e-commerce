import { useState } from 'react'
import { returnsHi } from '@/data/hi/returns'
import { returnsCopy } from '@/data/returns'
import { type ReturnActProps, useReturnAct } from '@/hooks/use-return-act'
import { api } from '@/lib/api'
import { fill, useCopy } from '@/lib/copy'
import type { ReturnDetail, ReturnPickup } from '@/lib/return-types'
import ChoiceChips from './choice-chips'
import ConfirmSheet from './confirm-sheet'

type ReturnPickupSheetProps = ReturnActProps & {
  detail: ReturnDetail
  name: string
  /** `approve` decides and says how it comes back; `arrange` only the second. */
  mode: 'approve' | 'arrange'
}

/** A courier that can collect comes first, unless the customer asked to send it themselves. */
function firstChoice(r: ReturnDetail): string {
  const courier = r.pickupCouriers[0]
  return courier && r.wantedPickup !== 'customer' ? courier.id : 'customer'
}

function toPickup(choice: string): ReturnPickup {
  return choice === 'customer' || choice === 'later'
    ? { method: choice }
    : { method: 'courier', providerId: choice }
}

/** Approve a return and pick how the parcel comes back; a courier is booked by the same tap. */
export default function ReturnPickupSheet({
  detail: r,
  name,
  mode,
  open,
  onClose,
  onUnsure,
}: ReturnPickupSheetProps) {
  // Hooks
  const { act } = useCopy(returnsCopy, returnsHi)
  const { busy, error, close, send } = useReturnAct({ onClose, onUnsure })
  const [choice, setChoice] = useState(() => firstChoice(r))

  // Event handlers
  const handleConfirm = () => {
    const input = { id: r.id, pickup: toPickup(choice) }
    send(() => (mode === 'approve' ? api.returns.approve(input) : api.returns.arrangePickup(input)))
  }

  // Render logic
  const copy = act.pickup
  const approving = mode === 'approve'
  const courier = r.pickupCouriers.find((c) => c.id === choice)?.label
  const words = { name, courier: courier ?? '' }
  const title = !approving
    ? copy.arrangeTitle
    : r.kind === 'exchange'
      ? copy.titleExchange
      : r.kind === 'warranty'
        ? copy.titleWarranty
        : copy.title
  const what = courier
    ? copy.courierBody
    : choice === 'later'
      ? copy.laterBody
      : approving
        ? copy.customerBody
        : copy.arrangeCustomerBody
  const hold = approving && r.kind === 'exchange' ? copy.hold : null
  const confirm = courier
    ? approving
      ? copy.confirmCourier
      : copy.arrangeCourier
    : approving
      ? copy.confirm
      : copy.arrangeCustomer
  const options = [
    ...r.pickupCouriers.map((c) => ({
      value: c.id,
      label: fill(copy.courier, { courier: c.label }),
    })),
    { value: 'customer', label: copy.customer },
    ...(approving ? [{ value: 'later', label: copy.later }] : []),
  ]

  return (
    <ConfirmSheet
      open={open}
      title={title}
      body={[fill(what, words), hold].filter(Boolean).join(' ')}
      confirmLabel={fill(confirm, words)}
      busy={busy}
      error={error}
      onConfirm={handleConfirm}
      onClose={close}
    >
      <ChoiceChips
        label={copy.question}
        options={options}
        value={choice}
        disabled={busy}
        onChange={setChoice}
      />
    </ConfirmSheet>
  )
}
