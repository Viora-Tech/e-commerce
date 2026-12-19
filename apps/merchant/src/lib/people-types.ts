import type { ApiClient } from '@commerce/api/client'

/** Answer types of the customer, search and inbox screens, read off the admin API's router. */
export type CustomerListItem = Awaited<ReturnType<ApiClient['customers']['list']>>['items'][number]
export type CustomerDetail = NonNullable<Awaited<ReturnType<ApiClient['customers']['get']>>>
export type CustomerOrder = CustomerDetail['orders'][number]
export type RiskOrder = Awaited<ReturnType<ApiClient['codRto']['orders']>>['items'][number]
export type ReturnListItem = Awaited<ReturnType<ApiClient['returns']['list']>>['items'][number]
export type ConversationRow = Awaited<ReturnType<ApiClient['inbox']['list']>>['rows'][number]
export type ChatPage = Awaited<ReturnType<ApiClient['inbox']['get']>>
export type ChatConversation = ChatPage['conversation']
export type ChatMessage = ChatPage['messages'][number]
export type ChatCards = ChatPage['cards']
export type ChatOrder = Awaited<ReturnType<ApiClient['inbox']['panel']>>['orders'][number]
