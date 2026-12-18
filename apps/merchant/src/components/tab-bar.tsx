import { type Href, useRouter } from 'expo-router'
import { AppWindow, House, Inbox, type LucideIcon, Search, Tag } from 'lucide-react-native'
import { Pressable, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { commonCopy } from '@/data/common'
import { commonHi } from '@/data/hi/common'
import { useCopy } from '@/lib/copy'
import { barShadow, colors, ICON_STROKE } from '@/lib/theme'

/** The part of the navigator's tab bar props this bar reads. */
type TabBarProps = {
  state: { index: number; routes: { key: string; name: string }[] }
}

type TabName = keyof typeof commonCopy.tabs

const TABS: Record<string, { tab: TabName; icon: LucideIcon; href: Href }> = {
  index: { tab: 'home', icon: House, href: '/' },
  orders: { tab: 'orders', icon: Inbox, href: '/orders' },
  products: { tab: 'products', icon: Tag, href: '/products' },
  search: { tab: 'search', icon: Search, href: '/search' },
  store: { tab: 'store', icon: AppWindow, href: '/store' },
}

/** Figma bar sits 1.75rem above the screen edge; on phones with a home bar, just above it. */
const BOTTOM_GAP = 28

/** The floating dark pill tab bar (Figma P1–P6): the open tab is a white pill with its name. */
export default function TabBar({ state }: TabBarProps) {
  // Hooks
  const router = useRouter()
  const insets = useSafeAreaInsets()
  const copy = useCopy(commonCopy, commonHi)

  // Render logic
  const bottom = Math.max(insets.bottom, BOTTOM_GAP)

  return (
    <View pointerEvents="box-none" className="absolute inset-x-0 items-center" style={{ bottom }}>
      <View
        accessibilityRole="tablist"
        style={barShadow}
        className="flex-row gap-1 rounded-full bg-night-bar p-1.5"
      >
        {state.routes.map((route, i) => {
          const meta = TABS[route.name]
          if (!meta) return null
          const on = i === state.index
          const Icon = meta.icon
          const label = copy.tabs[meta.tab]
          return (
            <Pressable
              key={route.key}
              accessibilityRole="tab"
              accessibilityLabel={label}
              accessibilityState={{ selected: on }}
              onPress={() => router.navigate(meta.href)}
              className={`flex-row items-center gap-1.5 rounded-full py-2.5 ${on ? 'bg-white px-3.5' : 'px-[0.6875rem]'}`}
            >
              <Icon size={19} color={on ? colors.ink : colors.barIcon} strokeWidth={ICON_STROKE} />
              {on ? <Text className="font-body-medium text-note text-ink">{label}</Text> : null}
            </Pressable>
          )
        })}
      </View>
    </View>
  )
}
