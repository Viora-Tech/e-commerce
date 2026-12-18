import { TextInput, type TextInputProps } from 'react-native'
import { cardShadow, colors } from '@/lib/theme'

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
> & { centered?: boolean }

/** The white pill field (Figma P19 "Work email"). */
export default function TextField({ centered = false, ...props }: TextFieldProps) {
  return (
    <TextInput
      {...props}
      autoCapitalize="none"
      autoCorrect={false}
      placeholderTextColor={colors.faint}
      style={cardShadow}
      className={`rounded-full bg-white px-5 py-4 font-body text-row text-ink ${centered ? 'text-center tracking-eyebrow' : ''}`}
    />
  )
}
