import type { LucideIcon } from 'lucide-react-native'
import { Text, TextInput, type TextInputProps, View } from 'react-native'
import { useTheme } from '@/hooks/use-theme'
import { ICON_STROKE } from '@/lib/theme'

type TextFieldProps = Pick<
  TextInputProps,
  | 'value'
  | 'onChangeText'
  | 'placeholder'
  | 'keyboardType'
  | 'autoComplete'
  | 'textContentType'
  | 'onSubmitEditing'
  | 'maxLength'
  | 'autoFocus'
  | 'returnKeyType'
> & {
  label: string
  icon?: LucideIcon
  centered?: boolean
}

/** A labelled field with a firm edge (Figma V2 "Work email"). */
export default function TextField({
  label,
  icon: Icon,
  centered = false,
  ...props
}: TextFieldProps) {
  // Hooks
  const { scheme, colors } = useTheme()

  return (
    <View className="gap-2">
      <Text className="font-body-medium text-note text-ink">{label}</Text>
      <View className="min-h-[3.5rem] flex-row items-center gap-2.5 rounded-field border-[0.09375rem] border-ink bg-surface px-4">
        {Icon ? <Icon size={18} color={colors.muted} strokeWidth={ICON_STROKE} /> : null}
        <TextInput
          {...props}
          accessibilityLabel={label}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardAppearance={scheme}
          placeholderTextColor={colors.muted}
          className={`min-w-0 flex-1 py-3.5 font-body-medium text-row text-ink ${centered ? 'text-center tracking-eyebrow' : ''}`}
        />
      </View>
    </View>
  )
}
