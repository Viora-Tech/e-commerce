'use client'

import { siteConfig } from '@commerce/config/site'
import { Gift } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { Card } from '@commerce/ui/shadcn/card'
import { Kbd } from '@commerce/ui/shadcn/kbd'
import { Tooltip, TooltipContent, TooltipTrigger } from '@commerce/ui/shadcn/tooltip'
import { parseAsInteger, parseAsString, parseAsStringLiteral, useQueryStates } from 'nuqs'
import { Suspense, useEffect, useRef, useState } from 'react'
import ExportGiftCardsDialog from '@/components/gift-cards/export-gift-cards-dialog'
import GiftCardStateTabs from '@/components/gift-cards/gift-card-state-tabs'
import GiftCardsBulkActions from '@/components/gift-cards/gift-cards-bulk-actions'
import StoreCreditCardsCard from '@/components/gift-cards/store-credit-cards-card'
import EmptyState from '@/components/layout/empty-state'
import Link from '@/components/layout/link'
import ProoflyListPage from '@/components/layout/proofly-list-page'
import RelativeTime from '@/components/layout/relative-time'
import StatusLabel from '@/components/status/status-label'
import ResourceTable, { type ResourceColumnSpec } from '@/components/table/resource-table'
import { GIFT_CARD_STATES, type GiftCardStateFilter, giftCardsContent } from '@/data/gift-cards'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import {
  CLEAR_GIFT_CARD_FILTERS,
  GIFT_CARD_FILTER_PARAMS,
  type GiftCardFilters,
  giftCardFilterGroups,
  giftCardFilterInput,
  hasGiftCardFilters,
} from '@/lib/gift-card-list-filters'
import { type ListQuery, sameListQuery } from '@/lib/list-query'
import { formatPaise } from '@/lib/money'
import { usePrimaryAction } from '@/lib/primary-action'
import { routes } from '@/lib/routes'

type ListResult = Awaited<ReturnType<typeof api.giftCards.list>>
type Item = ListResult['rows'][number]
type Query = ListQuery<GiftCardStateFilter>
type Copy = typeof giftCardsContent

type GiftCardsInitial = {
  query: Query
  result: ListResult
  allCount: number
}

const PER_PAGE = siteConfig.ui.rowsPerPage.default
/** Shopify hides these two until the columns menu shows them. */
const HIDDEN = ['expires', 'source']
const COLUMNS_KEY = 'gift-cards.columns'

/** `expiresOn` is a bare `YYYY-MM-DD`: read as local midnight so the day never shifts. */
const asDate = (d: Date | string) =>
  typeof d === 'string' && d.length === 10 ? new Date(`${d}T00:00:00`) : new Date(d)

function fetchCards(q: Query & GiftCardFilters, page: number, perPage: number) {
  return api.giftCards.list({
    page,
    perPage,
    q: q.query || undefined,
    state: q.status ?? undefined,
    ...giftCardFilterInput(q),
  })
}

function person(name: string | null, email: string | null, none: string) {
  if (!name && !email) return <span className="text-muted-foreground">{none}</span>
  return (
    <span className="flex flex-col text-left">
      <span className="text-body text-foreground">{name || email}</span>
      {name && email ? <span className="text-caption text-muted-foreground">{email}</span> : null}
    </span>
  )
}

/** Shopify's columns, in its order: code ending, status, customer, recipient, created, balance. */
function columns(copy: Copy): ResourceColumnSpec<Item>[] {
  return [
    {
      id: 'code',
      title: copy.columns.code,
      hideable: false,
      align: 'start',
      className: 'w-32 px-3',
      render: (g) => (
        <span className="font-mono text-body-strong tracking-wide">{g.lastCharacters}</span>
      ),
    },
    {
      id: 'status',
      title: copy.columns.status,
      align: 'start',
      render: (g) => <StatusLabel kind="giftCard" value={g.state} variant="soft" />,
    },
    {
      id: 'customer',
      title: copy.columns.customer,
      align: 'start',
      className: 'w-56 whitespace-normal',
      render: (g) => person(g.customerName, g.customerEmail, copy.noCustomer),
    },
    {
      id: 'recipient',
      title: copy.columns.recipient,
      align: 'start',
      className: 'w-56 whitespace-normal',
      render: (g) =>
        g.recipientEmail && g.recipientEmail !== g.customerEmail
          ? person(g.recipientName, g.recipientEmail, copy.noRecipient)
          : person(null, null, copy.noRecipient),
    },
    {
      id: 'created',
      title: copy.columns.created,
      align: 'start',
      sortValue: (g) => new Date(g.createdAt).getTime(),
      render: (g) => <RelativeTime value={g.createdAt} />,
    },
    {
      id: 'expires',
      title: copy.columns.expires,
      align: 'start',
      sortValue: (g) => g.expiresOn ?? '9999',
      render: (g) =>
        g.expiresOn ? (
          <RelativeTime value={asDate(g.expiresOn)} />
        ) : (
          <span className="text-muted-foreground-soft">{copy.never}</span>
        ),
    },
    {
      id: 'source',
      title: copy.columns.source,
      align: 'start',
      render: (g) =>
        g.source === 'purchase' ? copy.source.purchase(g.orderNumber) : copy.source.manual,
    },
    {
      id: 'balance',
      title: copy.columns.balance,
      align: 'end',
      sortValue: (g) => g.balancePaise,
      render: (g) => (
        <span className="tabular-nums">
          {copy.balanceOf(formatPaise(g.balancePaise), formatPaise(g.initialValuePaise))}
        </span>
      ),
    },
  ]
}

function GiftCardsContent({ initial }: { initial: GiftCardsInitial }) {
  // Hooks
  usePrimaryAction(routes.products.newGiftCard())
  const copy = useCopy(giftCardsContent)
  const [q, setQ] = useQueryStates(
    {
      query: parseAsString.withDefault(''),
      page: parseAsInteger.withDefault(1),
      perPage: parseAsInteger.withDefault(PER_PAGE),
      status: parseAsStringLiteral(GIFT_CARD_STATES),
      ...GIFT_CARD_FILTER_PARAMS,
    },
    { shallow: true },
  )
  const [result, setResult] = useState<ListResult>(initial.result)
  const [loading, setLoading] = useState(false)
  const [exporting, setExporting] = useState(false)
  const hydrated = useRef(false)

  useEffect(() => {
    // The server's first page is used once; after any change (including back to the first
    // tab) the list is fetched again, so it never keeps another tab's rows.
    const firstRun = !hydrated.current
    hydrated.current = true
    if (
      firstRun &&
      sameListQuery({ page: q.page, query: q.query, status: q.status }, initial.query) &&
      q.perPage === PER_PAGE &&
      !hasGiftCardFilters(q)
    )
      return
    let cancelled = false
    setLoading(true)
    fetchCards(q, q.page, q.perPage)
      .then((r) => !cancelled && setResult(r))
      .finally(() => !cancelled && setLoading(false))
    return () => {
      cancelled = true
    }
  }, [q, initial.query])

  // Helpers
  const refresh = async () => {
    setResult(await fetchCards(q, q.page, q.perPage))
  }

  // Event handlers
  const handleExportPage = (page: number, perPage: number, all: boolean) =>
    all ? api.giftCards.list({ page, perPage }) : fetchCards(q, page, perPage)

  // Render logic
  const fresh = initial.allCount === 0
  const narrowed = Boolean(q.query || q.status || hasGiftCardFilters(q))
  const groups = giftCardFilterGroups(q, copy.filters, (patch) => setQ({ ...patch, page: 1 }))
  const createButton = (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button render={<Link href={routes.products.newGiftCard()} />} nativeButton={false}>
            {copy.create}
          </Button>
        }
      />
      <TooltipContent>
        {copy.create} <Kbd>N</Kbd>
      </TooltipContent>
    </Tooltip>
  )
  const productButton = (
    <Button
      variant="outline"
      render={<Link href={routes.products.newGiftCardProduct()} />}
      nativeButton={false}
    >
      {copy.addProduct}
    </Button>
  )
  const actions = (
    <div className="flex flex-wrap items-center gap-2">
      {fresh ? null : productButton}
      <Button variant="outline" disabled={fresh} onClick={() => setExporting(true)}>
        {copy.export}
      </Button>
      {fresh ? null : createButton}
    </div>
  )

  return (
    <ProoflyListPage title={copy.heading} actions={actions}>
      {fresh ? (
        <Card className="py-10">
          <EmptyState
            heading={copy.start.heading}
            body={copy.start.body}
            icon={Gift}
            action={
              <div className="flex flex-wrap items-center justify-center gap-2">
                <Button
                  variant="outline"
                  render={<Link href={routes.products.newGiftCard()} />}
                  nativeButton={false}
                >
                  {copy.create}
                </Button>
                <Button
                  render={<Link href={routes.products.newGiftCardProduct()} />}
                  nativeButton={false}
                >
                  {copy.addProduct}
                </Button>
              </div>
            }
          />
        </Card>
      ) : (
        <ResourceTable
          resourceName={copy.resource}
          columns={columns(copy)}
          items={result.rows}
          getId={(g) => g.id}
          href={(g) => routes.products.giftCard(g.id)}
          defaultHidden={HIDDEN}
          columnsStorageKey={COLUMNS_KEY}
          bulkActions={(ids, clear) => (
            <GiftCardsBulkActions
              ids={ids}
              onDone={() => {
                clear()
                void refresh()
              }}
            />
          )}
          loading={loading}
          query={q.query}
          onQueryChange={(query) => setQ({ query, page: 1 }, { history: 'replace' })}
          onClearAll={() => setQ({ ...CLEAR_GIFT_CARD_FILTERS, query: '', status: null, page: 1 })}
          filterGroups={groups}
          views={
            <GiftCardStateTabs
              value={q.status}
              allCount={initial.allCount}
              onChange={(s) => setQ({ status: s, page: 1 })}
            />
          }
          page={q.page}
          perPage={q.perPage}
          onPerPageChange={(next) => setQ({ perPage: next, page: 1 })}
          total={result.total}
          onPageChange={(page) => setQ({ page })}
          empty={copy.empty}
        />
      )}
      <StoreCreditCardsCard onMoved={() => void refresh()} />
      <p className="text-center text-caption text-muted-foreground">{copy.voucherNote}</p>
      <ExportGiftCardsDialog
        open={exporting}
        onOpenChange={setExporting}
        pageRows={result.rows}
        matching={result.total}
        narrowed={narrowed}
        fetchPage={handleExportPage}
      />
    </ProoflyListPage>
  )
}

export default function GiftCardsPage({ initial }: { initial: GiftCardsInitial }) {
  return (
    <Suspense>
      <GiftCardsContent initial={initial} />
    </Suspense>
  )
}
