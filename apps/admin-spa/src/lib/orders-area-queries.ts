/**
 * The rest of the Orders area's server reads (drafts, abandoned checkouts, returns, shipments,
 * edit, packing slips), as React-free query options. Each mirrors its Next `page.tsx`.
 */

import { DOCUMENT_KINDS, type DocumentKind } from '@commerce/core/document-templates'
import { draftLabel, orderRef } from '@commerce/core/draft-number'
import { ABANDONED_LIST_FILTERS, DRAFT_LIST_FILTERS } from '@/data/drafts'
import { api } from '@/lib/api-client'
import { draftViewInput } from '@/lib/draft-list-filters'
import { parseListQuery, type SearchParams } from '@/lib/list-query'
import { RETURN_KIND_TABS, RETURN_LIST_FILTERS, returnListFilter } from '@/lib/return-filter'
import { parseRowsPerPage } from '@/lib/rows-per-page'
import { queryClient } from './query-client'
import { shellQuery } from './shell-queries'

/** A record that is not there (or a malformed id): null, so the page shows "not found". */
export function orMissing(err: unknown): null {
  const code = (err as { code?: unknown } | null)?.code
  if (code === 'NOT_FOUND' || code === 'BAD_REQUEST') return null
  throw err
}

export function draftsListQuery(search: SearchParams) {
  const query = parseListQuery(search, DRAFT_LIST_FILTERS)
  const perPage = parseRowsPerPage(search.perPage)
  const input = {
    page: query.page,
    perPage,
    search: query.query || undefined,
    ...draftViewInput(query.status),
  }
  return {
    queryKey: ['drafts', 'list', input] as const,
    queryFn: async () => {
      const [result, tiles] = await Promise.all([
        api.orders.listDrafts(input),
        api.orders.draftTiles(undefined),
      ])
      return { query, perPage, result, tiles }
    },
  }
}

export function draftDetailQuery(id: string) {
  return {
    queryKey: ['drafts', 'detail', id] as const,
    queryFn: async () => {
      const draft = await api.orders.getDraft({ id }).catch(orMissing)
      if (!draft || draft.draftSource === 'checkout')
        return { draft, invoiceSent: false, title: draft ? orderRef(draft) : null }
      const row = await api.orders.listDrafts({
        page: 1,
        perPage: 10,
        search: draft.draftNumber ? draftLabel(draft.draftNumber) : String(draft.number),
      })
      const invoiceSent = row.items.some((d) => d.id === id && d.invoiceSentAt !== null)
      return { draft, invoiceSent, title: orderRef(draft) }
    },
  }
}

export function abandonedListQuery(search: SearchParams) {
  const query = parseListQuery(search, ABANDONED_LIST_FILTERS)
  const perPage = parseRowsPerPage(search.perPage)
  const input = {
    page: query.page,
    perPage,
    sinceDays: 30,
    status: query.status ?? undefined,
    search: query.query || undefined,
  }
  return {
    queryKey: ['abandoned', 'list', input] as const,
    queryFn: async () => {
      const [result, stats, counts, dropOff] = await Promise.all([
        api.orders.listAbandoned(input),
        api.orders.abandonedStats(undefined),
        api.orders.abandonedStats({ days: 30 }),
        api.orders.checkoutDropOff(undefined),
      ])
      return { query, perPage, result, stats, counts, dropOff }
    },
  }
}

export function abandonedDetailQuery(id: string) {
  return {
    queryKey: ['abandoned', 'detail', id] as const,
    queryFn: () => api.orders.getAbandoned({ id }).catch(orMissing),
  }
}

export function returnsListQuery(search: SearchParams) {
  const query = parseListQuery(search, RETURN_LIST_FILTERS)
  const perPage = parseRowsPerPage(search.perPage)
  const kind = RETURN_KIND_TABS.find((k) => k === search.kind) ?? null
  const input = {
    page: query.page,
    perPage,
    search: query.query || undefined,
    ...returnListFilter(query.status),
    ...(kind ? { kind } : {}),
  }
  return {
    queryKey: ['returns', 'list', input] as const,
    queryFn: async () => {
      const [result, counts, aftercare] = await Promise.all([
        api.returns.list(input),
        api.returns.counts(undefined),
        api.aftercare.summary(undefined),
      ])
      return { query, kind, perPage, result, counts, aftercare }
    },
  }
}

export function returnDetailQuery(id: string) {
  return {
    queryKey: ['returns', 'detail', id] as const,
    queryFn: async () => {
      const detail = await api.returns.get({ id }).catch(orMissing)
      const more =
        detail && (detail.kind === 'exchange' || detail.kind === 'warranty')
          ? await api.aftercare.get({ id })
          : null
      return { detail, more }
    },
  }
}

/** One order for its edit and shipment pages, with the apps' order detail cards. */
export function orderWithCardsQuery(id: string) {
  return {
    queryKey: ['orders', 'withCards', id] as const,
    queryFn: async () => {
      const [order, shell] = await Promise.all([
        api.orders.get({ id }).catch(orMissing),
        queryClient.ensureQueryData(shellQuery()).catch(() => null),
      ])
      const apps = shell?.shell?.apps ?? []
      return {
        order,
        appCards: apps.filter((a) => a.installed && a.admin.orderDetailCard).map((a) => a.id),
      }
    },
  }
}

const PRINT_MAX = 100
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export const documentKind = (doc: string | undefined): DocumentKind =>
  DOCUMENT_KINDS.find((k) => k === doc) ?? 'packing_slip'

/** Packing slips and other print documents for up to 100 orders (`?ids=a,b&doc=`). */
export function packingSlipsQuery(ids: string, doc: string | undefined) {
  const kind = documentKind(doc)
  const wanted = [...new Set(ids.split(',').filter((id) => UUID.test(id)))].slice(0, PRINT_MAX)
  return {
    queryKey: ['orders', 'print', kind, wanted] as const,
    queryFn: async () => {
      const [found, view] = await Promise.all([
        Promise.all(wanted.map((id) => api.orders.get({ id }).catch(() => null))),
        api.documents.templates(undefined),
      ])
      const orders = found.filter((o) => o !== null)
      const template = view.templates.find((t) => t.kind === kind)
      return {
        kind,
        orders,
        html: template?.html ?? '',
        store: view.store,
        gstApp: view.gstApp,
        failed: orders.length < wanted.length,
      }
    },
  }
}
