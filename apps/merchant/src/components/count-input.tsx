import { useState } from 'react'
import { TextInput } from 'react-native'
import { useTheme } from '@/hooks/use-theme'

type CountInputProps = {
  label: string
  value: number
  /** What an emptied field means. */
  emptyValue: number
  onChange: (value: number) => void
  /** Text classes: size and weight. */
  className: string
}

/** A whole number that can be typed as well as stepped; up to six digits. */
export default function CountInput({
  label,
  value,
  emptyValue,
  onChange,
  className,
}: CountInputProps) {
  // Hooks
  const { scheme } = useTheme()
  const [typing, setTyping] = useState<string | null>(null)

  // Event handlers
  const handleText = (text: string) => {
    const digits = text.replace(/\D/g, '')
    setTyping(digits)
    onChange(digits === '' ? emptyValue : Number.parseInt(digits, 10))
  }

  // Render logic
  // A step while the field is open wins over the text typed before it.
  const meant = typing ? Number.parseInt(typing, 10) : emptyValue
  const shown = typing === null || meant !== value ? String(value) : typing

  return (
    <TextInput
      accessibilityLabel={label}
      value={shown}
      onChangeText={handleText}
      onBlur={() => setTyping(null)}
      keyboardType="number-pad"
      keyboardAppearance={scheme}
      returnKeyType="done"
      maxLength={6}
      selectTextOnFocus
      className={className}
    />
  )
}
