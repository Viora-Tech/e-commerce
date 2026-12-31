import { useQueryClient } from '@tanstack/react-query'
import { useRouter } from 'expo-router'
import { CreditCard, FileText, Lock, Search, SearchX, ShoppingBasket, X } from 'lucide-react-native'
import { useState } from 'react'
import BasketsHeroCard from '@/components/baskets-hero-card'
import Divider from '@/components/divider'
import EmptyCard from '@/components/empty-card'
import ErrorCard from '@/components/error-card'
import IconButton from '@/components/icon-button'
import PageHeader from '@/components/page-header'
import PillButton from '@/components/pill-button'
import Screen from '@/components/screen'
import SearchField from '@/components/search-field'
import SegmentedTabs from '@/components/segmented-tabs'
import SkeletonRows from '@/components/skeleton-rows'
import StaggerItem from '@/components/stagger-item'
import TrayCard from '@/components/tray-card'
import UnfinishedRow from '@/components/unfinished-row'
import UnpaidSheet from '@/components/unpaid-sheet'
import { unfinishedHi } from '@/data/hi/unfinished'
import { unfinishedCopy } from '@/data/unfinished'
import { useDebounced } from '@/hooks/use-debounced'
import { type BasketDays, type UnfinishedTab, useUnfinished } from '@/hooks/use-unfinished'
import { isForbidden } from '@/lib/api-error'
import { errorMessage } from '@/lib/auth-api'
import { fill, useCopy } from '@/lib/copy'
import { count, tabCount } from '@/lib/format'
import type { Draft } from '@/lib/unfinished'
import { basketRow, draftRow } from '@/lib/unfinished-rows'

const TABS: UnfinishedTab[] = ['left', 'unpaid', 'drafts']

const ICONS = { left: ShoppingBasket, unpaid: CreditCard, drafts: FileText }

/** Unfinished (Figma V2): who left checkout, who did not finish paying, and the shop's drafts. */
export default function UnfinishedScreen() {
  // Hooks
  const copy = useCopy(unfinishedCopy, unfinishedHi)
  const router = useRouter()
  const client = useQueryClient()
  const [tab, setTab] = useState<UnfinishedTab>('left')
  const [days, setDays] = useState<BasketDays>(7)
  const [searching, setSearching] = useState(false)
  const [typed, setTyped] = useState('')
  const [refreshing, setRefreshing] = useState(false)
  // The last one opened stays while its sheet slides away.
  const [item, setItem] = useState<Draft | null>(null)
  const [open, setOpen] = useState(false)
  const settled = useDebounced(typed.trim())
  const page = useUnfinished(tab, days, searching ? settled : '')

  // Event handlers
  const handleRefresh = async () => {
    setRefreshing(true)
    await client.refetchQueries({ queryKey: ['unfinished'], type: 'active' })
    setRefreshing(false)
  }
  const handleSearch = () => {
    setSearching(!searching)
    setTyped('')
  }
  const handleDraft = (d: Draft) => {
    if (d.source !== 'checkout') {
      router.push({ pathname: '/new-order', params: { id: d.id } })
      return
    }
    setItem(d)
    setOpen(true)
  }

  // Render logic
  const search = searching ? settled : ''
  const { counts, list } = page
  const parts = [
    counts.left ? fill(copy.eyebrow.left, { n: count(counts.left) }) : null,
    counts.unpaid ? fill(copy.eyebrow.unpaid, { n: count(counts.unpaid) }) : null,
    counts.drafts
      ? fill(counts.drafts === 1 ? copy.eyebrow.draftOne : copy.eyebrow.drafts, {
          n: count(counts.drafts),
        })
      : null,
  ].filter(Boolean)
  const eyebrow =
    parts.length > 0 ? parts.join(' · ') : counts.left === 0 ? copy.nothing : undefined
  const options = (page.drafts ? TABS : TABS.slice(0, 1)).map((value) => ({
    value,
    label: copy.tabs[value],
    count: tabCount(counts[value]),
  }))
  const refused = isForbidden(list.error)
  const rows = [
    ...page.baskets.map((b) => ({
      ...basketRow(b, copy),
      onPress: () => router.push({ pathname: '/left-checkout/[id]', params: { id: b.id } }),
    })),
    ...page.orders.map((d) => ({ ...draftRow(d, copy), onPress: () => handleDraft(d) })),
  ]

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
      {options.length > 1 ? (
        <SegmentedTabs options={options} value={tab} onChange={setTab} />
      ) : null}
      {searching ? (
        <SearchField
          value={typed}
          placeholder={copy.search}
          clearLabel={copy.closeSearch}
          onChange={setTyped}
        />
      ) : tab === 'left' && !refused ? (
        // Comes in with the rows below when the tab is opened, instead of popping up at once.
        <StaggerItem index={0}>
          <BasketsHeroCard days={days} />
        </StaggerItem>
      ) : null}
      {list.isPending ? (
        <SkeletonRows rows={5} />
      ) : list.isError ? (
        refused ? (
          <EmptyCard icon={Lock} title={copy.noAccess} />
        ) : (
          <ErrorCard message={errorMessage(list.error)} onRetry={() => list.refetch()} />
        )
      ) : rows.length === 0 ? (
        <EmptyCard
          icon={search ? SearchX : ICONS[tab]}
          title={search ? fill(copy.empty.search, { q: search }) : copy.empty[tab]}
          body={search ? undefined : copy.empty[`${tab}Body`]}
        />
      ) : (
        // Keyed by the tab, so its rows come in one after another again on a change.
        <TrayCard key={`${tab}-${days}-${search}`} inset="list">
          {rows.map(({ id, ...row }, i) => (
            <StaggerItem key={id} index={i}>
              {i > 0 ? <Divider inset /> : null}
              <UnfinishedRow {...row} />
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
      ) : tab === 'left' && days === 7 && list.isSuccess ? (
        <PillButton label={copy.showMonth} tone="light" onPress={() => setDays(30)} />
      ) : null}
      <UnpaidSheet item={item} open={open} onClose={() => setOpen(false)} />
    </Screen>
  )
}
