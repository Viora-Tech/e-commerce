import { History, Search } from 'lucide-react-native'
import { Text, View } from 'react-native'
import { searchHi } from '@/data/hi/search'
import { searchCopy } from '@/data/search'
import { useCopy } from '@/lib/copy'
import { clearRecentSearches, useRecentSearches } from '@/lib/recent-searches'
import Divider from './divider'
import EmptyCard from './empty-card'
import MenuRow from './menu-row'
import PressScale from './press-scale'
import StaggerItem from './stagger-item'
import TrayCard from './tray-card'

type RecentSearchesProps = {
  store: string | null | undefined
  onPick: (term: string) => void
}

/** Before anything is typed: the last searches on this phone, or what can be searched. */
export default function RecentSearches({ store, onPick }: RecentSearchesProps) {
  // Hooks
  const copy = useCopy(searchCopy, searchHi)
  const terms = useRecentSearches(store)

  // Event handlers
  const handleClear = () => {
    clearRecentSearches().catch(() => undefined)
  }

  // Early returns
  if (terms.length === 0) {
    return <EmptyCard icon={Search} title={copy.startTitle} body={copy.startBody} />
  }

  return (
    <View className="gap-2">
      <View className="min-h-8 flex-row items-center justify-between gap-3 px-2">
        <Text className="font-body-medium text-eyebrow tracking-eyebrow text-muted">
          {copy.recent}
        </Text>
        <PressScale accessibilityRole="button" hitSlop={8} onPress={handleClear}>
          <Text className="font-body-medium text-small text-ink">{copy.clearRecent}</Text>
        </PressScale>
      </View>
      <TrayCard inset="list">
        {terms.map((t, i) => (
          <StaggerItem key={t} index={i}>
            {i > 0 ? <Divider inset /> : null}
            <MenuRow icon={History} label={t} onPress={() => onPick(t)} />
          </StaggerItem>
        ))}
      </TrayCard>
    </View>
  )
}
