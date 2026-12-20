import { useQueryClient } from '@tanstack/react-query'
import { Plus, Search, SearchX, TicketPercent, X } from 'lucide-react-native'
import { useState } from 'react'
import { View } from 'react-native'
import DiscountRow from '@/components/discount-row'
import DiscountToggleSheet from '@/components/discount-toggle-sheet'
import Divider from '@/components/divider'
import EmptyCard from '@/components/empty-card'
import ErrorCard from '@/components/error-card'
import Eyebrow from '@/components/eyebrow'
import IconButton from '@/components/icon-button'
import OwnCodeSheet from '@/components/own-code-sheet'
import PageHeader from '@/components/page-header'
import PillButton from '@/components/pill-button'
import QuickCodeCard from '@/components/quick-code-card'
import Screen from '@/components/screen'
import SearchField from '@/components/search-field'
import SegmentedTabs from '@/components/segmented-tabs'
import SkeletonRows from '@/components/skeleton-rows'
import StaggerItem from '@/components/stagger-item'
import TrayCard from '@/components/tray-card'
import { discountsCopy } from '@/data/discounts'
import { discountsHi } from '@/data/hi/discounts'
import { useDebounced } from '@/hooks/use-debounced'
import { type DiscountsTab, useDiscountList, useDiscountStats } from '@/hooks/use-discounts'
import { useCan } from '@/hooks/use-member'
import { isForbidden } from '@/lib/api-error'
import { errorMessage } from '@/lib/auth-api'
import { fill, useCopy } from '@/lib/copy'
import type { DiscountItem } from '@/lib/discount-words'
import { count, tabCount } from '@/lib/format'

const TAB_ORDER: DiscountsTab[] = ['active', 'scheduled', 'expired', 'disabled', 'all']

/** Discounts (Figma V2): a quick one-time code to share, and every discount with its switch. */
export default function DiscountsScreen() {
  // Hooks
  const copy = useCopy(discountsCopy, discountsHi)
  const client = useQueryClient()
  const can = useCan()
  const stats = useDiscountStats()
  const [tab, setTab] = useState<DiscountsTab>('active')
  const [searching, setSearching] = useState(false)
  const [typed, setTyped] = useState('')
  const settled = useDebounced(typed.trim())
  const list = useDiscountList(tab, searching ? settled : '')
  const [refreshing, setRefreshing] = useState(false)
  const [asked, setAsked] = useState<{ item: DiscountItem; open: boolean } | null>(null)

  // A new number is a new, empty sheet; the old one stays to slide away.
  const [making, setMaking] = useState({ n: 0, open: false })

  // Event handlers
  const handleRefresh = async () => {
    setRefreshing(true)
    await client.refetchQueries({ queryKey: ['discounts'], type: 'active' })
    setRefreshing(false)
  }
  const handleSearch = () => {
    setSearching(!searching)
    setTyped('')
  }

  // Render logic
  const search = searching ? settled : ''
  const s = stats.data
  const writes = can('discounts.write')
  const totals: Partial<Record<DiscountsTab, number>> = s
    ? { active: s.active, scheduled: s.scheduled, expired: s.expired }
    : {}
  const options = TAB_ORDER.map((value) => ({
    value,
    label: copy.tabs[value],
    count: tabCount(totals[value]),
  }))
  const items = list.data?.pages.flatMap((p) => p.items) ?? []
  const refused = isForbidden(list.error)
  const eyebrow = s
    ? fill(copy.eyebrow, { n: count(s.active), m: count(s.usedThisMonth) })
    : undefined

  return (
    <Screen
      withTabBar={false}
      header={
        <PageHeader
          back
          eyebrow={eyebrow}
          title={copy.title}
          action={
            <View className="flex-row gap-2">
              <IconButton
                icon={searching ? X : Search}
                label={searching ? copy.closeSearch : copy.openSearch}
                onPress={handleSearch}
              />
              {writes ? (
                <IconButton
                  icon={Plus}
                  label={copy.own.open}
                  onPress={() => setMaking({ n: making.n + 1, open: true })}
                />
              ) : null}
            </View>
          }
        />
      }
      refreshing={refreshing}
      onRefresh={handleRefresh}
    >
      {searching ? (
        <SearchField
          value={typed}
          placeholder={copy.searchPlaceholder}
          clearLabel={copy.clearSearch}
          onChange={setTyped}
        />
      ) : (
        <>
          {writes ? <QuickCodeCard /> : null}
          <Eyebrow>{copy.yours}</Eyebrow>
          <SegmentedTabs options={options} value={tab} onChange={setTab} />
        </>
      )}
      {list.isPending ? (
        <SkeletonRows rows={4} />
      ) : list.isError ? (
        <ErrorCard
          message={refused ? copy.noAccess : errorMessage(list.error)}
          onRetry={refused ? undefined : () => list.refetch()}
        />
      ) : items.length === 0 ? (
        <EmptyCard
          icon={search ? SearchX : TicketPercent}
          title={search ? fill(copy.empty.search, { q: search }) : copy.empty[tab]}
        />
      ) : (
        // Keyed by the tab, so its rows come in one after another again on a filter change.
        <TrayCard key={search ? 'search' : tab} inset="list">
          {items.map((d, i) => (
            <StaggerItem key={d.id} index={i}>
              {i > 0 ? <Divider inset /> : null}
              <DiscountRow
                item={d}
                onToggle={
                  writes && d.lifecycle !== 'expired' && !d.managedBy
                    ? () => setAsked({ item: d, open: true })
                    : undefined
                }
              />
            </StaggerItem>
          ))}
        </TrayCard>
      )}
      {list.hasNextPage ? (
        <PillButton
          label={copy.more}
          tone="light"
          busy={list.isFetchingNextPage}
          onPress={() => list.fetchNextPage()}
        />
      ) : null}
      {making.n > 0 ? (
        <OwnCodeSheet
          key={making.n}
          open={making.open}
          onClose={() => setMaking({ ...making, open: false })}
        />
      ) : null}
      {asked ? (
        <DiscountToggleSheet
          key={asked.item.id}
          item={asked.item}
          open={asked.open}
          onClose={() => setAsked({ ...asked, open: false })}
        />
      ) : null}
    </Screen>
  )
}
