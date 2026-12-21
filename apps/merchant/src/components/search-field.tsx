import { Search, X } from 'lucide-react-native'
import { TextInput, View } from 'react-native'
import { useTheme } from '@/hooks/use-theme'
import { ICON_STROKE, pillShadow } from '@/lib/theme'
import PressScale from './press-scale'

type SearchFieldProps = {
  value: string
  placeholder: string
  clearLabel: string
  onChange: (value: string) => void
  /** Grey, inside a card. */
  quiet?: boolean
}

/** The white search pill above a list (Figma V2 "Search name, SKU or barcode"). */
export default function SearchField({
  value,
  placeholder,
  clearLabel,
  onChange,
  quiet = false,
}: SearchFieldProps) {
  // Hooks
  const { scheme, colors } = useTheme()

  return (
    <View
      style={quiet ? undefined : pillShadow(colors)}
      className={`min-h-12 flex-row items-center gap-2.5 rounded-full pl-4 pr-1 ${quiet ? 'bg-chip' : 'bg-surface'}`}
    >
      <Search size={20} color={colors.muted} strokeWidth={ICON_STROKE} />
      <TextInput
        value={value}
        onChangeText={onChange}
        accessibilityLabel={placeholder}
        placeholder={placeholder}
        placeholderTextColor={colors.muted}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardAppearance={scheme}
        returnKeyType="search"
        maxLength={100}
        className="min-w-0 flex-1 py-3 font-body text-row text-ink"
      />
      {value ? (
        <PressScale
          accessibilityRole="button"
          accessibilityLabel={clearLabel}
          onPress={() => onChange('')}
          className="size-11 items-center justify-center"
        >
          <X size={16} color={colors.muted} strokeWidth={ICON_STROKE} />
        </PressScale>
      ) : null}
    </View>
  )
}
