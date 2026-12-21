import { ChevronLeft } from 'lucide-react-native'
import { Text, View } from 'react-native'
import { newCodeHi } from '@/data/hi/new-code'
import { newCodeCopy } from '@/data/new-code'
import { useCopy } from '@/lib/copy'
import IconButton from './icon-button'

type NewCodeHeadProps = {
  title: string
  sub?: string
  onBack?: () => void
}

/** The title of one step on the sheet, with Back when there is a step before it. */
export default function NewCodeHead({ title, sub, onBack }: NewCodeHeadProps) {
  // Hooks
  const copy = useCopy(newCodeCopy, newCodeHi)

  return (
    <View className={`flex-row items-center gap-2.5 ${onBack ? '' : 'pl-1.5'}`}>
      {onBack ? <IconButton icon={ChevronLeft} label={copy.back} onPress={onBack} /> : null}
      <View className="min-w-0 flex-1 gap-0.5">
        <Text
          accessibilityRole="header"
          accessibilityLiveRegion="polite"
          className="font-body-semibold text-[1.375rem] tracking-name text-ink"
        >
          {title}
        </Text>
        {sub ? (
          <Text numberOfLines={1} className="font-body-medium text-note text-muted">
            {sub}
          </Text>
        ) : null}
      </View>
    </View>
  )
}
