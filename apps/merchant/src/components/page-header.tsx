import type { ReactNode } from 'react'
import { Text, View } from 'react-native'

type PageHeaderProps = {
  /** Small capitals above the title, e.g. "WAIMERS · SUN 14 DEC". */
  eyebrow?: string
  title: string
  /** Round buttons on the right (search, filter, bell). */
  actions?: ReactNode
}

/** The big page title with its eyebrow (Figma P1/P2 header). */
export default function PageHeader({ eyebrow, title, actions }: PageHeaderProps) {
  return (
    <View className="flex-row items-end gap-2.5 px-5 pb-2.5 pt-3.5">
      <View className="min-w-0 flex-1 gap-1">
        {eyebrow ? (
          <Text
            numberOfLines={1}
            className="font-body-medium text-eyebrow uppercase tracking-eyebrow text-muted"
          >
            {eyebrow}
          </Text>
        ) : null}
        <Text numberOfLines={1} className="font-body-bold text-title tracking-title text-ink">
          {title}
        </Text>
      </View>
      {actions}
    </View>
  )
}
