import { Text, TextInput, View } from 'react-native'
import { useTheme } from '@/hooks/use-theme'

type NoteFieldProps = {
  label: string
  value: string
  placeholder?: string
  disabled?: boolean
  /** The server's own limit for it. */
  maxLength?: number
  onChange: (value: string) => void
}

/** A few lines of free text with its question above, e.g. why a return is declined. */
export default function NoteField({
  label,
  value,
  placeholder,
  disabled = false,
  maxLength = 1000,
  onChange,
}: NoteFieldProps) {
  // Hooks
  const { scheme, colors } = useTheme()

  return (
    <View className="gap-2">
      <Text className="px-1 font-body-medium text-note text-ink">{label}</Text>
      <TextInput
        accessibilityLabel={label}
        value={value}
        onChangeText={onChange}
        editable={!disabled}
        placeholder={placeholder}
        placeholderTextColor={colors.muted}
        keyboardAppearance={scheme}
        multiline
        maxLength={maxLength}
        textAlignVertical="top"
        className="max-h-32 min-h-[4.5rem] rounded-field border border-line bg-surface p-3.5 font-body text-row text-ink"
      />
    </View>
  )
}
