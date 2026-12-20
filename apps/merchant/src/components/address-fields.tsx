import { INDIAN_STATE_NAMES } from '@commerce/core/states'
import { ChevronDown } from 'lucide-react-native'
import { useState } from 'react'
import { Text, View } from 'react-native'
import { newOrderHi } from '@/data/hi/new-order'
import { newOrderCopy } from '@/data/new-order'
import { useTheme } from '@/hooks/use-theme'
import { useCopy } from '@/lib/copy'
import type { DraftAddress } from '@/lib/draft-address'
import { ICON_STROKE } from '@/lib/theme'
import ChoiceChips from './choice-chips'
import PressScale from './press-scale'
import TextField from './text-field'
import TrayCard from './tray-card'

type AddressFieldsProps = {
  value: DraftAddress
  /** Under the PIN code: being looked up, or not known. */
  note: string | null
  onChange: (value: DraftAddress) => void
}

const STATES = Object.entries(INDIAN_STATE_NAMES)
  .map(([value, label]) => ({ value, label }))
  .sort((a, b) => a.label.localeCompare(b.label))

/** An Indian address, PIN code first because it fills in two of the others. */
export default function AddressFields({ value, note, onChange }: AddressFieldsProps) {
  // Hooks
  const { address: copy } = useCopy(newOrderCopy, newOrderHi)
  const { colors } = useTheme()
  const [choosing, setChoosing] = useState(false)

  // Event handlers
  const handleField = (key: keyof DraftAddress) => (text: string) =>
    onChange({ ...value, [key]: text })
  const handleState = (stateCode: string) => {
    setChoosing(false)
    onChange({ ...value, stateCode })
  }

  // Render logic
  const state = INDIAN_STATE_NAMES[value.stateCode]

  return (
    <TrayCard gapClass="gap-4">
      <View className="gap-1.5">
        <TextField
          label={copy.pincode}
          value={value.pincode}
          keyboardType="number-pad"
          autoComplete="off"
          maxLength={6}
          onChangeText={(text) => onChange({ ...value, pincode: text.replace(/\D/g, '') })}
        />
        {note ? (
          <Text accessibilityLiveRegion="polite" className="font-body text-note text-muted">
            {note}
          </Text>
        ) : null}
      </View>
      <TextField
        label={copy.line1}
        value={value.line1}
        autoComplete="off"
        maxLength={200}
        onChangeText={handleField('line1')}
      />
      <TextField
        label={copy.line2}
        value={value.line2}
        autoComplete="off"
        maxLength={200}
        onChangeText={handleField('line2')}
      />
      <TextField
        label={copy.city}
        value={value.city}
        autoComplete="off"
        maxLength={100}
        onChangeText={handleField('city')}
      />
      {choosing ? (
        <ChoiceChips
          label={copy.state}
          options={STATES}
          value={value.stateCode}
          onChange={handleState}
        />
      ) : (
        <View className="gap-2">
          <Text className="font-body-medium text-note text-ink">{copy.state}</Text>
          <PressScale
            accessibilityRole="button"
            accessibilityLabel={`${copy.state}: ${state ?? copy.pickState}`}
            onPress={() => setChoosing(true)}
            className="min-h-[3.5rem] flex-row items-center gap-2.5 rounded-field border-[0.09375rem] border-ink bg-surface px-4"
          >
            <Text
              className={`min-w-0 flex-1 font-body-medium text-row ${state ? 'text-ink' : 'text-muted'}`}
            >
              {state ?? copy.pickState}
            </Text>
            <ChevronDown size={18} color={colors.muted} strokeWidth={ICON_STROKE} />
          </PressScale>
        </View>
      )}
      <TextField
        label={copy.name}
        value={value.name}
        autoComplete="off"
        maxLength={100}
        onChangeText={handleField('name')}
      />
      <TextField
        label={copy.phone}
        value={value.phone}
        keyboardType="phone-pad"
        autoComplete="off"
        maxLength={20}
        onChangeText={handleField('phone')}
      />
    </TrayCard>
  )
}
