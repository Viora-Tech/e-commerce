'use client'

import type { ReturnKind } from '@commerce/core/returns'
import { AppWindow, CancelCircle, CheckIcon, PackageOpen } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { parseAsInteger, parseAsString, parseAsStringLiteral, useQueryStates } from 'nuqs'
import { Suspense, useEffect, useRef, useState } from 'react'
import ProoflyListPage from '@/components/layout/proofly-list-page'
import { returnColumns } from '@/components/returns/return-columns'
import ReturnKindTabs from '@/components/returns/return-kind-tabs'
import ReturnsHeaderActions from '@/components/returns/returns-header-actions'
import ReturnsListDialogs, {
  listActions,
  type ReturnsListRequest,
} from '@/components/returns/returns-list-dialogs'
import ResourceTable from '@/components/table/resource-table'
import RowMenu from '@/components/table/row-menu'
import ViewSelect from '@/components/table/view-select'
import { aftercareListContent } from '@/data/aftercare'
import { returnFiltersContent } from '@/data/order-list-filters'
import { returnDetailContent, returnListActionsContent, returnsContent } from '@/data/returns'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { type ListQuery, sameListQuery } from '@/lib/list-query'
import { useRouter } from '@/lib/navigation'
import {
  RETURN_KIND_TABS,
  RETURN_LIST_FILTERS,
  type ReturnListFilter,
  returnListFilter,
} from '@/lib/return-filter'
import {
  CLEAR_RETURN_FILTERS,
  hasReturnFilters,
  RETURN_FILTER_PARAMS,
  type ReturnFilters,
  returnFilterGroups,
  returnFilterInput,
} from '@/lib/return-list-filters'
import { routes } from '@/lib/routes'
import { parseRowsPerPage } from '@/lib/rows-per-page'

type ListResult = Awaited<ReturnType<typeof api.returns.list>>
type Item = ListResult['items'][number]
type Counts = Awaited<ReturnType<typeof api.returns.counts>>
type Summary = Awaited<ReturnType<typeof api.aftercare.summary>>

type ReturnsInitial = {
  query: ListQuery<ReturnListFilter>
  kind: ReturnKind | null
  perPage: number
  result: ListResult
  counts: Counts
  aftercare: Summary
}

type Query = ListQuery<ReturnListFilter> & ReturnFilters & { kind: ReturnKind | null }

function fetchReturns(q: Query, perPage: number) {
  return api.returns.list({
    page: q.page,
    perPage,
    search: q.query || undefined,
    ...returnListFilter(q.status),
    ...(q.kind ? { kind: q.kind } : {}),
    ...returnFilterInput(q),
  })
}

function ReturnsContent({ initial }: { initial: ReturnsInitial }) {
  // Hooks
  const copy = useCopy(returnsContent)
  const kinds = useCopy(aftercareListContent)
  const detail = useCopy(returnDetailContent)
  const actions = useCopy(returnListActionsContent)
  const filterCopy = useCopy(returnFiltersContent)
  const router = useRouter()
  const fmt = useFormat()
  const [q, setQ] = useQueryStates(
    {
      query: parseAsString.withDefault(''),
      page: parseAsInteger.withDefault(1),
      status: parseAsStringLiteral(RETURN_LIST_FILTERS),
      kind: parseAsStringLiteral(RETURN_KIND_TABS),
      perPage: parseAsInteger.withDefault(initial.perPage),
      ...RETURN_FILTER_PARAMS,
    },
    { shallow: true },
  )
  const [items, setItems] = useState<Item[]>(initial.result.items)
  const [total, setTotal] = useState(initial.result.total)
  const [loading, setLoading] = useState(false)
  const [request, setRequest] = useState<ReturnsListRequest | null>(null)

  const hydrated = useRef(false)

  useEffect(() => {
    const size = parseRowsPerPage(q.perPage)
    // The server's first page is used once; after any change (including back to the first
    // tab) the list is fetched again, so it never keeps another tab's rows.
    const firstRun = !hydrated.current
    hydrated.current = true
    if (
      firstRun &&
      size === initial.perPage &&
      q.kind === initial.kind &&
      !hasReturnFilters(q) &&
      sameListQuery({ page: q.page, query: q.query, status: q.status }, initial.query)
    )
      return
    let cancelled = false
    setLoading(true)
    fetchReturns(q, size)
      .then((r) => {
        if (cancelled) return
        setItems(r.items)
        setTotal(r.total)
      })
      .finally(() => !cancelled && setLoading(false))
    return () => {
      cancelled = true
    }
  }, [q, initial.query, initial.kind, initial.perPage])

  // Helpers
  const reload = async () => {
    const r = await fetchReturns(q, parseRowsPerPage(q.perPage))
    setItems(r.items)
    setTotal(r.total)
    // The tab counts and the summary line come from the server render.
    router.refresh()
  }
  const ask = (kind: ReturnsListRequest['kind'], ids: string[], clear: () => void = () => {}) =>
    setRequest({ kind, ids, clear })

  // Event handlers
  const handleDone = () => {
    setRequest(null)
    reload().catch(() => undefined)
  }

  // Render logic
  const { page, query, status, kind } = q
  const perPage = parseRowsPerPage(q.perPage)
  const groups = returnFilterGroups(q, filterCopy, (patch) => setQ({ ...patch, page: 1 }))
  const c = initial.counts
  const counts: Record<ReturnListFilter, number | undefined> = {
    requested: c.requested,
    inProgress: c.inProgress,
    received: c.received,
    done: undefined,
    rto: c.rto,
  }

  // With exchanges and warranty claims off (and none on record) the page is the plain Returns list.
  const a = initial.aftercare
  const showKinds = a.exchanges || a.warranty || c.exchange > 0 || c.warranty > 0
  const views = showKinds ? RETURN_LIST_FILTERS.filter((s) => s !== 'rto') : RETURN_LIST_FILTERS
  const empty =
    kind === 'warranty'
      ? { heading: kinds.emptyWarranty, body: kinds.emptyWarrantyBody[a.warranty ? 'on' : 'off'] }
      : kind === 'exchange'
        ? {
            heading: kinds.emptyExchange,
            body: kinds.emptyExchangeBody[a.exchanges ? 'on' : 'off'],
          }
        : { heading: copy.empty, body: copy.subtitle }

  return (
    <ProoflyListPage
      title={copy.title}
      summary={
        c.requested > 0
          ? copy.needDecision(c.requested)
          : showKinds
            ? kinds.nothingToDecide
            : copy.subtitle
      }
      actions={<ReturnsHeaderActions waitingBrands={a.waitingBrands} claims={a.warranty} />}
    >
      {showKinds ? (
        <ReturnKindTabs value={kind} counts={c} onChange={(k) => setQ({ kind: k, page: 1 })} />
      ) : null}
      <ResourceTable
        fill
        resourceName={copy.resource}
        columns={returnColumns(copy, kinds, fmt)}
        items={items}
        getId={(r) => r.id}
        href={(r) => routes.orders.returnDetail(r.id)}
        rowActions={(r) => {
          const can = listActions(r)
          return (
            <RowMenu
              items={[
                { label: copy.openReturn, href: routes.orders.returnDetail(r.id), icon: AppWindow },
                {
                  label: detail.decision.approve,
                  icon: CheckIcon,
                  hidden: !can.approve,
                  separatorBefore: true,
                  onSelect: () => ask('approve', [r.id]),
                },
                {
                  label: detail.receive.button,
                  icon: PackageOpen,
                  hidden: !can.receive,
                  onSelect: () => ask('receive', [r.id]),
                },
                {
                  label: actions.close,
                  hidden: !can.resolve,
                  onSelect: () => ask('close', [r.id]),
                },
                {
                  label: detail.rejectDialog.confirm,
                  icon: CancelCircle,
                  destructive: true,
                  hidden: !can.reject,
                  onSelect: () => ask('reject', [r.id]),
                },
              ]}
            />
          )
        }}
        selectable
        bulkActions={(ids, clear) => (
          <>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => ask('approve', ids, clear)}
            >
              <CheckIcon aria-hidden="true" />
              {actions.approveSelected(ids.length)}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => ask('close', ids, clear)}
            >
              {actions.closeSelected(ids.length)}
            </Button>
          </>
        )}
        loading={loading}
        query={query}
        onQueryChange={(query) => setQ({ query, page: 1 }, { history: 'replace' })}
        onClearAll={() => setQ({ ...CLEAR_RETURN_FILTERS, query: '', status: null, page: 1 })}
        filterGroups={groups}
        views={
          <ViewSelect<ReturnListFilter | null>
            label={copy.viewLabel}
            value={status}
            onChange={(s) => setQ({ status: s, page: 1 })}
            formatCount={fmt.number}
            options={[
              { value: null, label: copy.tabs.all, count: c.all },
              ...views.map((s) => ({
                value: s,
                label: copy.tabs[s],
                ...(counts[s] !== undefined ? { count: counts[s] } : {}),
              })),
            ]}
          />
        }
        page={page}
        perPage={perPage}
        total={total}
        onPageChange={(page) => setQ({ page })}
        onPerPageChange={(n) => setQ({ perPage: n, page: 1 })}
        empty={empty}
      />
      <ReturnsListDialogs
        request={request}
        items={items}
        onClose={() => setRequest(null)}
        onDone={handleDone}
      />
    </ProoflyListPage>
  )
}

export default function ReturnsPage({ initial }: { initial: ReturnsInitial }) {
  return (
    <Suspense>
      <ReturnsContent initial={initial} />
    </Suspense>
  )
}
