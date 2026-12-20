import { useState } from 'react'
import { newOrderHi } from '@/data/hi/new-order'
import { newOrderCopy } from '@/data/new-order'
import { useCopy } from '@/lib/copy'
import { cleanContact, contactProblem } from '@/lib/draft-contact'
import type { DraftCustomer } from '@/lib/draft-form'
import ConfirmSheet from './confirm-sheet'
import ContactFields from './contact-fields'

type DraftContactSheetProps = {
  open: boolean
  customer: DraftCustomer
  onSave: (customer: DraftCustomer) => void
  onClose: () => void
}

/** The email and mobile number this one order uses; the customer's own page is not touched. */
export default function DraftContactSheet({
  open,
  customer,
  onSave,
  onClose,
}: DraftContactSheetProps) {
  // Hooks
  const { customer: copy } = useCopy(newOrderCopy, newOrderHi)
  const [contact, setContact] = useState({
    name: customer.name,
    phone: customer.phone,
    email: customer.email,
  })
  const [error, setError] = useState<string | null>(null)

  // Event handlers
  const handleSave = () => {
    const problem = contactProblem(contact, false)
    if (problem) {
      setError(copy[problem])
      return
    }
    onSave({ ...customer, ...cleanContact(contact) })
    onClose()
  }

  return (
    <ConfirmSheet
      open={open}
      title={copy.editTitle}
      body={copy.editBody}
      confirmLabel={copy.use}
      error={error}
      onConfirm={handleSave}
      onClose={onClose}
    >
      <ContactFields
        value={contact}
        withName={customer.id === null}
        onChange={(next) => {
          setError(null)
          setContact(next)
        }}
      />
    </ConfirmSheet>
  )
}
