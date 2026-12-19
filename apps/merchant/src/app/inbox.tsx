import { Check, Inbox, MessageCircleOff, Search, X } from 'lucide-react-native'
import { Fragment, useState } from 'react'
import ConversationRow from '@/components/conversation-row'
import Divider from '@/components/divider'
import EmptyCard from '@/components/empty-card'
import ErrorCard from '@/components/error-card'
import IconButton from '@/components/icon-button'
import PageHeader from '@/components/page-header'
import PillButton from '@/components/pill-button'
import ReplyTimeCard from '@/components/reply-time-card'
import Screen from '@/components/screen'
import SearchField from '@/components/search-field'
import SegmentedTabs from '@/components/segmented-tabs'
import SkeletonRows from '@/components/skeleton-rows'
import StaggerItem from '@/components/stagger-item'
import TrayCard from '@/components/tray-card'
import { inboxHi } from '@/data/hi/inbox'
import { inboxCopy } from '@/data/inbox'
import { useDebounced } from '@/hooks/use-debounced'
import { useFreshIds } from '@/hooks/use-fresh-ids'
import { type InboxTab, useConversations, useInboxCounts } from '@/hooks/use-inbox'
import { errorMessage } from '@/lib/auth-api'
import { fill, useCopy } from '@/lib/copy'
import { count, tabCount } from '@/lib/format'

const TAB_ORDER: InboxTab[] = ['unread', 'all', 'whatsapp', 'web']

/** Inbox (Figma V2): shoppers' chats from WhatsApp and the store, unread ones first. */
export default function InboxScreen() {
  // Hooks
  const copy = useCopy(inboxCopy, inboxHi)
  const [tab, setTab] = useState<InboxTab>('unread')
  const [searching, setSearching] = useState(false)
  const [typed, setTyped] = useState('')
  const search = useDebounced(typed.trim())
  const counts = useInboxCounts()
  // A search looks through every chat, whatever tab was open.
  const chats = useConversations(search ? 'all' : tab, search, counts.data !== undefined)
  const fresh = useFreshIds(
    chats.data?.pages.flatMap((p) => p.rows.map((r) => r.id)) ?? [],
    `${tab}-${search}`,
    chats.data !== undefined,
  )
  const [refreshing, setRefreshing] = useState(false)

  // Event handlers
  const handleRefresh = async () => {
    setRefreshing(true)
    await Promise.all([counts.refetch(), counts.data ? chats.refetch() : undefined])
    setRefreshing(false)
  }

  const handleToggleSearch = () => {
    setSearching(!searching)
    setTyped('')
  }

  // Early returns
  const code = (counts.error as { code?: unknown } | null)?.code
  if (!counts.data && (code === 'PRECONDITION_FAILED' || code === 'FORBIDDEN')) {
    const missing = code === 'PRECONDITION_FAILED'
    return (
      <Screen header={<PageHeader back title={copy.title} />} withTabBar={false}>
        <EmptyCard
          icon={MessageCircleOff}
          title={missing ? copy.notInstalled : copy.noAccess}
          body={missing ? copy.notInstalledBody : undefined}
        />
      </Screen>
    )
  }

  // Render logic
  const rows = chats.data?.pages.flatMap((p) => p.rows) ?? []
  const unread = counts.data?.unread
  const eyebrow =
    unread === undefined
      ? undefined
      : unread > 0
        ? fill(copy.unreadEyebrow, { n: count(unread) })
        : copy.noUnread
  const numbers: Partial<Record<InboxTab, number>> = { unread, all: counts.data?.all }
  const options = TAB_ORDER.map((value) => ({
    value,
    label: copy.tabs[value],
    count: tabCount(numbers[value]),
  }))
  // A poll that fails keeps what is on screen; only a first read that fails says so.
  const failed =
    !counts.data && counts.isError ? counts : !chats.data && chats.isError ? chats : null
  const empty = search
    ? { icon: Search, title: fill(copy.empty.search, { q: search }) }
    : tab === 'unread'
      ? {
          icon: Check,
          title: copy.empty.unread,
          body: copy.empty.unreadBody,
          action: { label: copy.empty.seeAll, onPress: () => setTab('all') },
        }
      : { icon: Inbox, title: copy.empty.other }

  return (
    <Screen
      header={
        <PageHeader
          back
          eyebrow={eyebrow}
          title={copy.title}
          action={
            <IconButton
              icon={searching ? X : Search}
              label={searching ? copy.closeSearch : copy.search}
              onPress={handleToggleSearch}
            />
          }
        />
      }
      withTabBar={false}
      refreshing={refreshing}
      onRefresh={handleRefresh}
    >
      {searching ? (
        <SearchField
          value={typed}
          onChange={setTyped}
          placeholder={copy.searchPlaceholder}
          clearLabel={copy.clearSearch}
        />
      ) : (
        <>
          {counts.data ? <ReplyTimeCard /> : null}
          <SegmentedTabs options={options} value={tab} onChange={setTab} />
        </>
      )}
      {failed ? (
        <ErrorCard message={errorMessage(failed.error)} onRetry={() => failed.refetch()} />
      ) : chats.isPending ? (
        <SkeletonRows rows={6} />
      ) : rows.length === 0 ? (
        <EmptyCard {...empty} />
      ) : (
        // Keyed by the tab, so its rows come in one after another again on a filter change.
        <Fragment key={search ? 'search' : tab}>
          <TrayCard inset="list">
            {rows.map((r, i) => (
              <StaggerItem key={r.id} index={i} fresh={fresh.has(r.id)}>
                {i > 0 ? <Divider inset /> : null}
                <ConversationRow chat={r} />
              </StaggerItem>
            ))}
          </TrayCard>
        </Fragment>
      )}
      {chats.hasNextPage ? (
        <PillButton
          label={copy.more}
          tone="light"
          busy={chats.isFetchingNextPage}
          onPress={() => chats.fetchNextPage()}
        />
      ) : null}
    </Screen>
  )
}
