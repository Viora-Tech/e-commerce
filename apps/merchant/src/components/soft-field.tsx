import { Check } from 'lucide-react-native'
import { useState } from 'react'
import { Text, TextInput, type TextInputProps, View } from 'react-native'
import { useTheme } from '@/hooks/use-theme'
import { ICON_STROKE } from '@/lib/theme'

type SoftFieldProps = Pick<
  TextInputProps,
  'placeholder' | 'keyboardType' | 'maxLength' | 'returnKeyType' | 'autoFocus' | 'multiline'
> & {
  label: string
  value: string
  /** Shown while the field is not being typed in, e.g. with grouped thousands. */
  shown?: string
  prefix?: string
  /** Already done, so it cannot be changed: a tick at the end. */
  done?: boolean
  /** Left out for a value that is only shown. */
  onChange?: (text: string) => void
}

/** A grey field with its label inside (Figma "Code you scanned", "New product"). */
export default function SoftField({
  label,
  value,
  shown,
  prefix,
  done = false,
  onChange,
  ...props
}: SoftFieldProps) {
  // Hooks
  const { colors, scheme } = useTheme()
  const [focused, setFocused] = useState(false)

  // Render logic
  const edge = focused ? 'border-ink' : 'border-transparent'

  return (
    <View
      accessible={!onChange}
      accessibilityLabel={onChange ? undefined : `${label}: ${value}`}
      className={`flex-row items-center gap-2.5 rounded-tile border-[0.09375rem] bg-chip px-3.5 pb-2.5 pt-2 ${edge}`}
    >
      <View className="min-w-0 flex-1 gap-0.5">
        <Text className="font-body text-small text-muted">{label}</Text>
        {onChange ? (
          <View className="flex-row items-center">
            {prefix ? (
              <Text className={`font-body-semibold text-lead ${value ? 'text-ink' : 'text-muted'}`}>
                {prefix}
              </Text>
            ) : null}
            <TextInput
              {...props}
              // A long text wraps, but Enter still ends it.
              submitBehavior="blurAndSubmit"
              accessibilityLabel={label}
              value={focused ? value : (shown ?? value)}
              onChangeText={onChange}
              onFocus={() => setFocused(true)}
              onBlur={() => setFocused(false)}
              keyboardAppearance={scheme}
              placeholderTextColor={colors.muted}
              className="min-h-7 min-w-0 flex-1 p-0 font-body-semibold text-lead text-ink"
            />
          </View>
        ) : (
          <Text selectable className="font-body-semibold text-lead text-ink">
            {value}
          </Text>
        )}
      </View>
      {done ? <Check size={18} color={colors.ink} strokeWidth={ICON_STROKE} /> : null}
    </View>
  )
}
