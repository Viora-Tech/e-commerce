'use client'

import { lazyPart } from '@/lib/lazy-part'

/*
 * The Orders list's dialogs, closed at load: each one's code loads when it first opens
 * (render it only once used, `useOpenedOnce`), not with the list.
 */

export const OrdersBulkDialogs = lazyPart(() => import('./orders-bulk-dialogs'), { ssr: false })

export const BulkFulfilDialog = lazyPart(() => import('./bulk-fulfil-dialog'), { ssr: false })

export const DeleteTestOrdersDialog = lazyPart(() => import('./delete-test-orders-dialog'), {
  ssr: false,
})
