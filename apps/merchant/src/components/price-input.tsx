import { useState } from 'react'
import { Text, TextInput, View } from 'react-native'
import { useTheme } from '@/hooks/use-theme'
import { groupedRupees } from '@/lib/rupees'

type PriceInputProps = {
  label: string
  text: string
  placeholder: string
  /** The amount cannot be saved as typed: a red edge, with the reason in words under the card. */
  invalid: boolean
  onChange: (text: string) => void
  /** `hero` is the card's one big number; `field` the small one. */
  size?: 'hero' | 'field'
}

const WORD = {
  hero: 'text-amount tracking-hero font-body-semibold',
  field: 'text-lead font-body-medium',
} as const
const BOX = { hero: 'rounded-tile px-3.5', field: 'min-h-11 rounded-icon px-3' } as const

/** Rupees typed into a grey field; the thousands are grouped while it is not being typed in. */
export default function PriceInput({
  label,
  text,
  placeholder,
  invalid,
  onChange,
  size = 'field',
}: PriceInputProps) {
  // Hooks
  const { scheme, colors } = useTheme()
  const [focused, setFocused] = useState(false)

  return (
    <View
      className={`flex-row items-center border-[0.09375rem] bg-chip ${BOX[size]} ${invalid ? 'border-bad' : focused ? 'border-ink' : 'border-transparent'}`}
    >
      <Text className={`${WORD[size]} ${text ? 'text-ink' : 'text-muted'}`}>₹</Text>
      <TextInput
        accessibilityLabel={label}
        value={focused ? text : groupedRupees(text)}
        onChangeText={onChange}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        keyboardType="decimal-pad"
        keyboardAppearance={scheme}
        returnKeyType="done"
        maxLength={12}
        placeholder={placeholder}
        placeholderTextColor={colors.muted}
        className={`min-w-0 flex-1 p-0 ${size === 'hero' ? 'py-1' : 'py-2'} ${WORD[size]} text-ink`}
      />
    </View>
  )
}
