import { useInfiniteQuery, useMutation, useQuery } from '@tanstack/react-query'
import { useIsFocused } from 'expo-router'
import { useEffect } from 'react'
import { api } from '@/lib/api'
import { isUnsure } from '@/lib/api-error'
import { withNewest, withOlder } from '@/lib/chat-thread'
import { chatKey } from '@/lib/outbox'
import type { ChatPage, ConversationRow } from '@/lib/people-types'
import { queryClient } from '@/lib/query-client'
import { useAppActive } from './use-app-active'

/** The Inbox tabs (Figma V2); there is no email channel in Inbox. */
export type InboxTab = 'unread' | 'all' | 'whatsapp' | 'web'

type Cursor = Pick<ConversationRow, 'id' | 'lastMessageAt'>

/** New messages in the open chat, as often as the admin's own fallback. */
const CHAT_POLL_MS = 4_000
const LIST_POLL_MS = 15_000

const FILTERS = {
  unread: { view: 'unread' },
  all: { view: 'all' },
  whatsapp: { view: 'all', channel: 'whatsapp' },
  web: { view: 'all', channel: 'web' },
} as const

/** Polls only while this screen is in front and the app is open. */
function usePolling(ms: number): number | false {
  const focused = useIsFocused()
  const active = useAppActive()
  return focused && active ? ms : false
}

/** A dropped connection is asked again; a refusal (no access, not installed) stays a refusal. */
const pollUnlessRefused = (error: Error | null, poll: number | false) =>
  error && !isUnsure(error) ? false : poll

/** How many chats wait unread; refused when Inbox is not installed or the role may not read it. */
export function useInboxCounts(enabled = true) {
  const poll = usePolling(LIST_POLL_MS)
  return useQuery({
    queryKey: ['inbox', 'counts'],
    queryFn: () => api.inbox.counts(),
    enabled,
    retry: false,
    refetchInterval: (q) => pollUnlessRefused(q.state.error, poll),
  })
}

/** The chats of one tab, newest first, 30 at a time. */
export function useConversations(tab: InboxTab, search: string, enabled: boolean) {
  const poll = usePolling(LIST_POLL_MS)
  return useInfiniteQuery({
    queryKey: ['inbox', 'list', tab, search],
    initialPageParam: undefined as Cursor | undefined,
    queryFn: ({ pageParam, signal }) =>
      api.inbox.list(
        {
          ...FILTERS[tab],
          ...(search ? { search } : {}),
          ...(pageParam ? { cursor: pageParam } : {}),
        },
        { signal },
      ),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    enabled,
    refetchInterval: (q) => pollUnlessRefused(q.state.error, poll),
  })
}

/** The typical wait for a first reply, last 7 days. */
export function useReplyTime(enabled: boolean) {
  return useQuery({
    queryKey: ['inbox', 'metrics'],
    queryFn: () => api.inbox.metrics({ days: 7 }),
    enabled,
    staleTime: 5 * 60_000,
  })
}

/** One chat. Every read brings the newest messages and keeps the older ones already loaded. */
export function useChat(id: string) {
  const poll = usePolling(CHAT_POLL_MS)
  return useQuery({
    queryKey: chatKey(id),
    queryFn: async () => {
      const page = await api.inbox.get({ id })
      return withNewest(queryClient.getQueryData<ChatPage>(chatKey(id)), page)
    },
    refetchInterval: (q) => pollUnlessRefused(q.state.error, poll),
    refetchOnMount: 'always',
  })
}

/** The page before the oldest message shown. */
export function useOlderMessages(id: string) {
  return useMutation({
    mutationFn: (beforeId: string) => api.inbox.get({ id, beforeId }),
    onSuccess: (page) => {
      queryClient.setQueryData<ChatPage>(chatKey(id), (chat) =>
        chat ? withOlder(chat, page) : chat,
      )
    },
  })
}

/** Marks the chat read while it is on screen: when it opens, and again for each new message. */
export function useMarkSeen(id: string, chat: ChatPage | undefined) {
  const focused = useIsFocused()
  const active = useAppActive()
  const unread = (chat?.conversation.unreadStaff ?? 0) > 0
  const due = focused && active && unread ? chat?.messages.at(-1)?.id : undefined
  useEffect(() => {
    if (!due) return
    api.inbox
      .markSeen({ id })
      .then(() =>
        Promise.all([
          queryClient.invalidateQueries({ queryKey: ['inbox', 'counts'] }),
          queryClient.invalidateQueries({ queryKey: ['inbox', 'list'] }),
        ]),
      )
      .catch(() => undefined)
  }, [id, due])
}

/** The customer behind the chat: their latest order and phone number. */
export function useChatPanel(id: string) {
  return useQuery({
    queryKey: ['inbox', 'panel', id],
    queryFn: () => api.inbox.panel({ id }),
    retry: false,
  })
}

/** The store's saved replies; free to use. */
export function useQuickReplies(enabled: boolean) {
  return useQuery({
    queryKey: ['inbox', 'quickReplies'],
    queryFn: () => api.inbox.quickReplies.list(),
    enabled,
    staleTime: 5 * 60_000,
  })
}

/** Whether AI suggestions are set up and on; asking this costs nothing. */
export function useAiAvailable(enabled: boolean) {
  return useQuery({
    queryKey: ['inbox', 'ai'],
    queryFn: async () => (await api.inbox.aiAvailable()).available,
    enabled,
    retry: false,
    staleTime: 5 * 60_000,
  })
}

/** Reply drafts by AI. Spends the store's AI allowance, so it runs only on a tap, never retried. */
export function useSuggestReplies(id: string) {
  return useMutation({
    mutationFn: async (forMessageId: string) => {
      const { replies } = await api.inbox.suggestReplies({ id })
      return { forMessageId, replies }
    },
  })
}
