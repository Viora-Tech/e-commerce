import { newOrderHi } from '@/data/hi/new-order'
import { newOrderCopy } from '@/data/new-order'
import { useCopy } from '@/lib/copy'
import type { Contact } from '@/lib/draft-contact'
import TextField from './text-field'
import TrayCard from './tray-card'

type ContactFieldsProps = {
  value: Contact
  withName: boolean
  onChange: (value: Contact) => void
}

/** Name, mobile number and email of the person an order is for. */
export default function ContactFields({ value, withName, onChange }: ContactFieldsProps) {
  // Hooks
  const { customer: copy } = useCopy(newOrderCopy, newOrderHi)

  return (
    <TrayCard gapClass="gap-4">
      {withName ? (
        <TextField
          label={copy.name}
          value={value.name}
          autoFocus
          autoComplete="off"
          maxLength={200}
          onChangeText={(name) => onChange({ ...value, name })}
        />
      ) : null}
      <TextField
        label={copy.phone}
        value={value.phone}
        keyboardType="phone-pad"
        autoComplete="off"
        maxLength={20}
        onChangeText={(phone) => onChange({ ...value, phone })}
      />
      <TextField
        label={copy.email}
        value={value.email}
        placeholder={copy.emailPlaceholder}
        keyboardType="email-address"
        autoComplete="off"
        maxLength={200}
        onChangeText={(email) => onChange({ ...value, email })}
      />
    </TrayCard>
  )
}
