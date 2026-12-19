import { useQueryClient } from '@tanstack/react-query'
import { PackageCheck, Search, SearchX, Undo2, X } from 'lucide-react-native'
import { useState } from 'react'
import Divider from '@/components/divider'
import EmptyCard from '@/components/empty-card'
import ErrorCard from '@/components/error-card'
import IconButton from '@/components/icon-button'
import PageHeader from '@/components/page-header'
import PillButton from '@/components/pill-button'
import ReturnRow from '@/components/return-row'
import ReturnsHeroCard from '@/components/returns-hero-card'
import Screen from '@/components/screen'
import SearchField from '@/components/search-field'
import SegmentedTabs from '@/components/segmented-tabs'
import SkeletonRows from '@/components/skeleton-rows'
import StaggerItem from '@/components/stagger-item'
import TrayCard from '@/components/tray-card'
import { returnsHi } from '@/data/hi/returns'
import { returnsCopy } from '@/data/returns'
import { useDebounced } from '@/hooks/use-debounced'
import { type ReturnsTab, useReturnCounts, useReturnList } from '@/hooks/use-returns'
import { isForbidden } from '@/lib/api-error'
import { errorMessage } from '@/lib/auth-api'
import { fill, useCopy } from '@/lib/copy'
import { count, tabCount } from '@/lib/format'

const TAB_ORDER: ReturnsTab[] = ['requested', 'inProgress', 'received', 'done', 'rto', 'all']

/** Returns (Figma V2): what waits for a decision, then every return by how far it is. */
export default function ReturnsScreen() {
  // Hooks
  const copy = useCopy(returnsCopy, returnsHi)
  const client = useQueryClient()
  const counts = useReturnCounts()
  const [tab, setTab] = useState<ReturnsTab>('requested')
  const [searching, setSearching] = useState(false)
  const [typed, setTyped] = useState('')
  const settled = useDebounced(typed.trim())
  const list = useReturnList(tab, searching ? settled : '')
  const [refreshing, setRefreshing] = useState(false)

  // Event handlers
  const handleRefresh = async () => {
    setRefreshing(true)
    await client.refetchQueries({ queryKey: ['returns'], type: 'active' })
    setRefreshing(false)
  }
  const handleSearch = () => {
    setSearching(!searching)
    setTyped('')
  }

  // Render logic
  const search = searching ? settled : ''
  const c = counts.data
  const open = c ? c.requested + c.inProgress + c.received : 0
  const eyebrow = !c
    ? undefined
    : open === 0
      ? copy.allClear
      : c.requested > 0
        ? fill(copy.eyebrowDecide, { n: count(open), m: count(c.requested) })
        : fill(copy.eyebrow, { n: count(open) })
  // The server has no count for "Done", and "All" needs none.
  const totals: Partial<Record<ReturnsTab, number>> = c
    ? { requested: c.requested, inProgress: c.inProgress, received: c.received, rto: c.rto }
    : {}
  const options = TAB_ORDER.map((value) => ({
    value,
    label: copy.tabs[value],
    count: tabCount(totals[value]),
  }))
  const items = list.data?.pages.flatMap((p) => p.items) ?? []
  const refused = isForbidden(list.error)

  return (
    <Screen
      withTabBar={false}
      header={
        <PageHeader
          back
          eyebrow={eyebrow}
          title={copy.title}
          action={
            <IconButton
              icon={searching ? X : Search}
              label={searching ? copy.closeSearch : copy.openSearch}
              onPress={handleSearch}
            />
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
          {c && open > 0 ? (
            <ReturnsHeroCard toDecide={c.requested} coming={c.inProgress} arrived={c.received} />
          ) : null}
          <SegmentedTabs options={options} value={tab} onChange={setTab} />
        </>
      )}
      {list.isPending ? (
        <SkeletonRows rows={5} />
      ) : list.isError ? (
        <ErrorCard
          message={refused ? copy.noAccess : errorMessage(list.error)}
          onRetry={refused ? undefined : () => list.refetch()}
        />
      ) : items.length === 0 ? (
        <EmptyCard
          icon={search ? SearchX : tab === 'requested' ? PackageCheck : Undo2}
          title={search ? fill(copy.empty.search, { q: search }) : copy.empty[tab]}
          body={!search && tab === 'requested' ? copy.empty.requestedBody : undefined}
        />
      ) : (
        // Keyed by the tab, so its rows come in one after another again on a filter change.
        <TrayCard key={search ? 'search' : tab} inset="list">
          {items.map((r, i) => (
            <StaggerItem key={r.id} index={i}>
              {i > 0 ? <Divider inset /> : null}
              <ReturnRow item={r} />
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
    </Screen>
  )
}
