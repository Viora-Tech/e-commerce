import { useRouter } from 'expo-router'
import { ChevronLeft } from 'lucide-react-native'
import type { ReactNode } from 'react'
import { Text, View } from 'react-native'
import { commonCopy } from '@/data/common'
import { commonHi } from '@/data/hi/common'
import { useCopy } from '@/lib/copy'
import IconButton from './icon-button'

type PageHeaderProps = {
  /** Small capitals above the title, e.g. "WAIMERS · SUN 14 DEC". */
  eyebrow?: string
  title: string
  /** A pushed page: a back button and a smaller title (order, order alerts, customers). */
  back?: boolean
  /** Round buttons at the end of the header. */
  action?: ReactNode
}

/** The page title with its eyebrow (Figma V2 headers). */
export default function PageHeader({ eyebrow, title, back = false, action }: PageHeaderProps) {
  // Hooks
  const copy = useCopy(commonCopy, commonHi)
  const router = useRouter()

  return (
    <View className={`flex-row items-center gap-3 pb-2.5 pt-3 ${back ? 'px-4' : 'px-5'}`}>
      {back ? (
        <IconButton icon={ChevronLeft} label={copy.back} onPress={() => router.back()} />
      ) : null}
      <View className="min-w-0 flex-1 gap-0.5">
        {eyebrow ? (
          <Text
            numberOfLines={1}
            className="font-body-medium text-eyebrow uppercase tracking-eyebrow text-muted"
          >
            {eyebrow}
          </Text>
        ) : null}
        <Text
          accessibilityRole="header"
          numberOfLines={1}
          className={`font-body-semibold text-ink ${back ? 'text-page tracking-name' : 'text-title tracking-title'}`}
        >
          {title}
        </Text>
      </View>
      {action}
    </View>
  )
}
