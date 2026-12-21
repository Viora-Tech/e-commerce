import { UserPlus } from 'lucide-react-native'
import { useState } from 'react'
import { Text } from 'react-native'
import { newOrderHi } from '@/data/hi/new-order'
import { newOrderCopy } from '@/data/new-order'
import { useCustomerPick } from '@/hooks/use-customer-pick'
import { useCan } from '@/hooks/use-member'
import { useCopy } from '@/lib/copy'
import { cleanContact, contactProblem } from '@/lib/draft-contact'
import type { DraftCustomer } from '@/lib/draft-form'
import type { CustomerDetail } from '@/lib/people-types'
import BottomSheet from './bottom-sheet'
import ConfirmPanel from './confirm-panel'
import ContactFields from './contact-fields'
import CustomerFinder from './customer-finder'
import MenuRow from './menu-row'
import PillButton from './pill-button'
import TrayCard from './tray-card'

type DraftCustomerSheetProps = {
  open: boolean
  onPick: (customer: CustomerDetail) => void
  /** Somebody who is not saved as a customer. */
  onContact: (customer: DraftCustomer) => void
  onClose: () => void
}

/** "Who is it for?": a customer found by name, email or phone, or a new one. */
export default function DraftCustomerSheet({
  open,
  onPick,
  onContact,
  onClose,
}: DraftCustomerSheetProps) {
  // Hooks
  const { customer: copy } = useCopy(newOrderCopy, newOrderHi)
  const can = useCan()
  const picking = useCustomerPick((customer) => {
    onPick(customer)
    onClose()
  }, copy)
  const [making, setMaking] = useState(false)
  const [contact, setContact] = useState({ name: '', phone: '', email: '' })

  // Event handlers
  const handleBack = () => {
    picking.setError(null)
    setMaking(false)
  }
  const handleMake = () => {
    const problem = contactProblem(contact, true)
    if (problem) {
      picking.setError(copy[problem])
      return
    }
    const clean = cleanContact(contact)
    if (mayCreate) {
      void picking.create(clean)
      return
    }
    onContact({ id: null, ...clean, orders: null, spentPaise: null })
    onClose()
  }

  // Render logic
  const mayFind = can('customers.read')
  // Adding one reads them back, so it needs both.
  const mayCreate = mayFind && can('customers.write')
  const form = making || !mayFind

  return (
    <BottomSheet open={open} busy={picking.busy} onClose={onClose}>
      {form ? (
        <ConfirmPanel
          title={copy.newTitle}
          body={mayCreate ? copy.newBody : copy.onceBody}
          confirmLabel={mayCreate ? copy.save : copy.use}
          cancelLabel={mayFind ? copy.back : undefined}
          busy={picking.busy}
          disabled={picking.stuck}
          error={picking.error}
          onConfirm={handleMake}
          onClose={mayFind ? handleBack : onClose}
        >
          <ContactFields
            value={contact}
            withName
            onChange={(next) => {
              picking.setError(null)
              setContact(next)
            }}
          />
        </ConfirmPanel>
      ) : (
        <>
          <Text
            accessibilityRole="header"
            className="px-1 font-body-semibold text-page tracking-name text-ink"
          >
            {copy.title}
          </Text>
          <TrayCard inset="list">
            <MenuRow icon={UserPlus} label={copy.makeNew} onPress={() => setMaking(true)} />
          </TrayCard>
          <CustomerFinder enabled={open} busy={picking.busy} onPick={picking.pick} />
          {picking.error ? (
            <Text accessibilityRole="alert" className="px-1 font-body-medium text-body text-bad">
              {picking.error}
            </Text>
          ) : null}
          <PillButton label={copy.close} tone="light" disabled={picking.busy} onPress={onClose} />
        </>
      )}
    </BottomSheet>
  )
}
