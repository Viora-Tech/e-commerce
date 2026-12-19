import { useSyncExternalStore } from 'react'
import { api } from './api'
import { isUnsure } from './api-error'
import { errorMessage } from './auth-api'
import { mergeMessages } from './chat-thread'
import { canRetry, marked, type Outgoing, queued, without } from './outbox-rules'
import type { ChatPage } from './people-types'
import { queryClient } from './query-client'

/*
 * Replies the server has not confirmed yet. They live outside the chat screen, so leaving and
 * opening the chat again still shows one that is on its way or failed, with the same clientId.
 */

/** No answer by then counts as "no connection"; sending again is safe (see outbox-rules). */
const ANSWER_MS = 30_000

let list: Outgoing[] = []
const listeners = new Set<() => void>()

function set(next: Outgoing[]) {
  list = next
  for (const l of listeners) l()
}

export const chatKey = (id: string) => ['inbox', 'chat', id] as const

const newClientId = () =>
  `app-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`

async function post(item: Pick<Outgoing, 'clientId' | 'conversationId' | 'body'>): Promise<void> {
  const { clientId, conversationId, body } = item
  const stop = new AbortController()
  const timer = setTimeout(() => stop.abort(), ANSWER_MS)
  try {
    const { message } = await api.inbox.send(
      { conversationId, clientId, kind: 'text', body },
      { signal: stop.signal },
    )
    queryClient.setQueryData<ChatPage>(chatKey(conversationId), (chat) =>
      chat ? { ...chat, messages: mergeMessages(chat.messages, [message]) } : chat,
    )
    set(without(list, clientId))
    queryClient.invalidateQueries({ queryKey: ['inbox'] }).catch(() => undefined)
  } catch (err) {
    set(
      isUnsure(err)
        ? marked(list, clientId, 'unsure')
        : marked(list, clientId, 'refused', errorMessage(err)),
    )
  } finally {
    clearTimeout(timer)
  }
}

/** Sends one reply to the customer. Called only from the Send button. */
export function sendReply(conversationId: string, body: string): void {
  const draft = { clientId: newClientId(), conversationId, body }
  set(queued(list, draft))
  post(draft)
}

/** Try again on a failed reply: the same message with the same clientId, never a second one. */
export function retryReply(clientId: string): void {
  const item = list.find((o) => o.clientId === clientId)
  if (!item || !canRetry(list, clientId)) return
  set(marked(list, clientId, 'sending'))
  post(item)
}

export function dropReply(clientId: string): void {
  set(without(list, clientId))
}

/** Logging out. */
export function clearOutbox(): void {
  set([])
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useOutbox(): Outgoing[] {
  return useSyncExternalStore(
    subscribe,
    () => list,
    () => list,
  )
}
