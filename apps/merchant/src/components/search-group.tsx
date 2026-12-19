import type { ReactNode } from 'react'
import { Text, View } from 'react-native'
import { searchHi } from '@/data/hi/search'
import { searchCopy } from '@/data/search'
import { fill, useCopy } from '@/lib/copy'
import { count } from '@/lib/format'
import Divider from './divider'
import ErrorCard from './error-card'
import PillButton from './pill-button'
import PressScale from './press-scale'
import SkeletonRows from './skeleton-rows'
import StaggerItem from './stagger-item'
import TrayCard from './tray-card'

export type SearchRow = { id: string; row: ReactNode }

type SearchGroupProps = {
  title: string
  rows: SearchRow[]
  /** How many there are in all; more than shown gives "See all". */
  total: number
  loading: boolean
  failed: boolean
  error?: string | null
  onRetry: () => void
  /** In All: opens this kind's own tab. */
  onSeeAll?: () => void
  /** In its own tab: the next page. */
  onMore?: () => void
  loadingMore?: boolean
}

/** One kind of result under its name (Figma V2); nothing at all when it found nothing. */
export default function SearchGroup({
  title,
  rows,
  total,
  loading,
  failed,
  error,
  onRetry,
  onSeeAll,
  onMore,
  loadingMore = false,
}: SearchGroupProps) {
  // Hooks
  const copy = useCopy(searchCopy, searchHi)

  // Early returns
  if (!loading && !failed && rows.length === 0) return null

  return (
    <View className="gap-2">
      <View className="min-h-8 flex-row items-center justify-between gap-3 px-2">
        <Text className="font-body-medium text-eyebrow uppercase tracking-eyebrow text-muted">
          {title}
        </Text>
        {onSeeAll ? (
          <PressScale accessibilityRole="button" hitSlop={8} onPress={onSeeAll}>
            <Text className="font-body-medium text-small text-ink">
              {fill(copy.seeAll, { n: count(total) })}
            </Text>
          </PressScale>
        ) : null}
      </View>
      {loading ? (
        <SkeletonRows rows={2} />
      ) : failed ? (
        <ErrorCard message={error} onRetry={onRetry} />
      ) : (
        <TrayCard inset="list">
          {rows.map((r, i) => (
            <StaggerItem key={r.id} index={i}>
              {i > 0 ? <Divider inset /> : null}
              {r.row}
            </StaggerItem>
          ))}
        </TrayCard>
      )}
      {onMore ? (
        <PillButton label={copy.more} tone="light" busy={loadingMore} onPress={onMore} />
      ) : null}
    </View>
  )
}
