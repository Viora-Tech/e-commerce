import { useState } from 'react'
import { commonCopy } from '@/data/common'
import { commonHi } from '@/data/hi/common'
import { newOrderHi } from '@/data/hi/new-order'
import { newOrderCopy } from '@/data/new-order'
import { usePincode } from '@/hooks/use-pincode'
import { openAdmin } from '@/lib/contact'
import { fill, useCopy } from '@/lib/copy'
import { type DraftAddress, isAbroad, missingParts, NO_ADDRESS } from '@/lib/draft-address'
import type { DraftCustomer } from '@/lib/draft-form'
import AddressFields from './address-fields'
import ConfirmSheet from './confirm-sheet'

type DraftAddressSheetProps = {
  open: boolean
  value: DraftAddress | null
  customer: DraftCustomer | null
  draftId: string | null
  onSave: (address: DraftAddress) => void
  onClose: () => void
}

const LABEL = {
  pincode: 'pincode',
  line1: 'line1',
  city: 'city',
  stateCode: 'state',
  name: 'name',
  phone: 'phone',
} as const

/** "Where does it go?" An Indian address; the PIN code fills in the city and state. */
export default function DraftAddressSheet({
  open,
  value,
  customer,
  draftId,
  onSave,
  onClose,
}: DraftAddressSheetProps) {
  // Hooks
  const { address: copy } = useCopy(newOrderCopy, newOrderHi)
  const common = useCopy(commonCopy, commonHi)
  const [form, setForm] = useState<DraftAddress>(
    () => value ?? { ...NO_ADDRESS, name: customer?.name ?? '', phone: customer?.phone ?? '' },
  )
  const [error, setError] = useState<string | null>(null)
  const pin = usePincode((found) => setForm((f) => ({ ...f, ...found })))

  // Event handlers
  const handleChange = (next: DraftAddress) => {
    setError(null)
    if (next.pincode !== form.pincode) void pin.look(next.pincode)
    setForm(next)
  }
  const handleSave = () => {
    const missing = missingParts(form)
    if (missing.length > 0) {
      setError(fill(copy.missing, { parts: missing.map((p) => copy[LABEL[p]]).join(', ') }))
      return
    }
    onSave(form)
    onClose()
  }

  // Early returns
  if (isAbroad(form)) {
    return (
      <ConfirmSheet
        open={open}
        title={copy.abroadTitle}
        body={copy.abroadBody}
        confirmLabel={copy.web}
        disabled={!draftId}
        onConfirm={() => void openAdmin(`/orders/drafts/${draftId}`, common.noBrowser)}
        onClose={onClose}
      />
    )
  }

  return (
    <ConfirmSheet
      open={open}
      title={copy.title}
      confirmLabel={copy.save}
      busy={pin.looking}
      error={error}
      onConfirm={handleSave}
      onClose={onClose}
    >
      <AddressFields
        value={form}
        note={pin.looking ? copy.looking : pin.unknown ? copy.unknown : null}
        onChange={handleChange}
      />
    </ConfirmSheet>
  )
}
