'use client'

import { shortLinkPath, tagSummary } from '@commerce/core/marketing'
import { ExternalLink, Folder, LinkIcon, Plus, Trash2 } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { type ReactNode, useEffect, useState } from 'react'
import { toast } from 'sonner'
import AnalyticsTopBar from '@/components/analytics/analytics-top-bar'
import ConfirmDialog from '@/components/layout/confirm-dialog'
import EmptyState from '@/components/layout/empty-state'
import PageBody from '@/components/layout/page-body'
import ResourceTable, { type ResourceColumnSpec } from '@/components/table/resource-table'
import RowMenu from '@/components/table/row-menu'
import { growthLinksContent } from '@/data/growth'
import { growthCampaignTabsContent } from '@/data/growth-home'
import { linkQrContent } from '@/data/growth-report'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import type { Formatters } from '@/lib/format'
import { routes } from '@/lib/routes'
import { runBatched } from '@/lib/run-batched'
import LinkDialog from './link-dialog'
import LinkQrDialog from './link-qr-dialog'
import LinksTrendCard from './links-trend-card'

type ListResult = Awaited<ReturnType<typeof api.shortLinks.list>>
type Item = ListResult['items'][number]
type Totals = Awaited<ReturnType<typeof api.shortLinks.totals>>

type LinksPageProps = {
  storefrontOrigin: string
  /** Campaigns | Tracking links, under the header. */
  tabs?: ReactNode
}

const PER_PAGE = 25

function linkColumns(
  copy: typeof growthLinksContent,
  fmt: Formatters,
  host: string,
): ResourceColumnSpec<Item>[] {
  return [
    {
      id: 'link',
      title: copy.columns.link,
      hideable: false,
      sortValue: (l) => l.name,
      align: 'start',
      className: 'w-[26%] whitespace-normal',
      render: (l) => (
        <span className="flex flex-col text-left">
          <span className="line-clamp-1 text-ink-strong">{l.name}</span>
          <span className="text-caption text-muted-foreground">{`${host}${shortLinkPath(l.slug)}`}</span>
        </span>
      ),
    },
    {
      id: 'tags',
      title: copy.columns.tags,
      align: 'start',
      className: 'w-[34%] whitespace-normal',
      render: (l) => (
        <span className="line-clamp-1 text-muted-foreground">{tagSummary(l) || copy.noTags}</span>
      ),
    },
    {
      id: 'clicks',
      title: copy.columns.clicks,
      align: 'end',
      sortValue: (l) => l.clicks,
      render: (l) => <span className="tabular-nums">{fmt.number(l.clicks)}</span>,
    },
    {
      id: 'orders',
      title: copy.columns.orders,
      align: 'end',
      sortValue: (l) => l.orders,
      render: (l) => <span className="tabular-nums">{fmt.number(l.orders)}</span>,
    },
    {
      id: 'revenue',
      title: copy.columns.revenue,
      align: 'end',
      sortValue: (l) => l.revenuePaise,
      render: (l) => <span className="tabular-nums">{fmt.money(l.revenuePaise)}</span>,
    },
    {
      id: 'created',
      title: copy.columns.created,
      sortValue: (l) => new Date(l.createdAt).getTime(),
      render: (l) => (
        <span className="text-muted-foreground tabular-nums">{fmt.day(l.createdAt)}</span>
      ),
    },
  ]
}

/**
 * Growth → Links (Figma "Marketing / Links list"): short `/l/<slug>` links with their tracking
 * tags, clicks, the orders they brought and that revenue, a QR code per link, and New link.
 */
export default function LinksPage({ storefrontOrigin, tabs }: LinksPageProps) {
  // Hooks
  const copy = useCopy(growthLinksContent)
  const tabsCopy = useCopy(growthCampaignTabsContent)
  const qrCopy = useCopy(linkQrContent)
  const fmt = useFormat()
  const [result, setResult] = useState<ListResult | null>(null)
  const [totals, setTotals] = useState<Totals | null>(null)
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(1)
  const [editing, setEditing] = useState<Item | 'new' | null>(null)
  const [deleting, setDeleting] = useState<Item | null>(null)
  const [qr, setQr] = useState<Item | null>(null)
  /** Selected links waiting on the bulk delete confirm. */
  const [bulkDeleting, setBulkDeleting] = useState<{ ids: string[]; clear: () => void } | null>(
    null,
  )
  const [reloadKey, setReloadKey] = useState(0)
  /* A failed read shows "Could not load links" with Try again in the table, not a spinner. */
  const [failed, setFailed] = useState(false)
  // The page of links, and the totals across all of them.
  useEffect(() => {
    if (reloadKey < 0) return
    let live = true
    setFailed(false)
    api.shortLinks
      .list({ page, perPage: PER_PAGE, search: query || undefined })
      .then((r) => live && setResult(r))
      .catch(() => live && setFailed(true))
    api.shortLinks
      .totals()
      .then((t) => live && setTotals(t))
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [page, query, reloadKey])

  // Event handlers
  const reload = () => setReloadKey((k) => k + 1)
  const handleCopy = async (l: Item) => {
    try {
      await navigator.clipboard.writeText(`${storefrontOrigin}${shortLinkPath(l.slug)}`)
      toast.success(copy.copied)
    } catch {
      // Clipboard blocked: the short address is in the row to copy by hand.
    }
  }
  const handleSaved = () => {
    setEditing(null)
    reload()
  }
  const handleDelete = async () => {
    if (!deleting) return
    try {
      await api.shortLinks.delete({ id: deleting.id })
      toast.success(copy.deleted)
      reload()
    } catch (err) {
      toast.error(errorText(err, String(err)))
    } finally {
      setDeleting(null)
    }
  }
  const handleBulkDelete = async () => {
    if (!bulkDeleting) return
    const { done, failed } = await runBatched(bulkDeleting.ids, (id) =>
      api.shortLinks.delete({ id }),
    )
    const message = copy.bulkDelete.deleted(done)
    if (failed === 0) toast.success(message)
    else toast.warning(`${message} · ${copy.bulkDelete.failed(failed)}`)
    bulkDeleting.clear()
    reload()
  }

  // Render logic
  const host = new URL(storefrontOrigin).host
  const empty = totals !== null && totals.links === 0
  const newButton = (
    <Button onClick={() => setEditing('new')}>
      <Plus aria-hidden />
      {copy.newLink}
    </Button>
  )

  return (
    <PageBody>
      <AnalyticsTopBar
        section={
          tabs
            ? { label: tabsCopy.title, href: routes.growth.campaigns(), icon: Folder }
            : { label: copy.title, href: routes.growth.trackingLinks(), icon: LinkIcon }
        }
        actions={newButton}
      />
      {tabs}
      {totals === null || empty ? null : (
        <p className="text-caption text-muted-foreground">
          {copy.summary(totals.links, fmt.number(totals.clicks), fmt.number(totals.orders))}
        </p>
      )}
      <LinksTrendCard reloadKey={reloadKey} />
      {empty ? (
        <EmptyState
          variant="page"
          icon={ExternalLink}
          heading={copy.empty.heading}
          body={copy.empty.body}
          action={newButton}
        />
      ) : (
        <ResourceTable
          resourceName={copy.resource}
          columns={linkColumns(copy, fmt, host)}
          items={result?.items ?? []}
          getId={(l) => l.id}
          loading={result === null && !failed}
          error={failed ? { heading: copy.loadFailed, onRetry: reload } : undefined}
          selectable
          bulkActions={(ids, clear) => (
            <Button
              type="button"
              variant="destructive"
              size="sm"
              onClick={() => setBulkDeleting({ ids, clear })}
            >
              <Trash2 aria-hidden />
              {copy.bulkDelete.action}
            </Button>
          )}
          query={query}
          onQueryChange={(q) => {
            setPage(1)
            setQuery(q)
          }}
          page={page}
          perPage={PER_PAGE}
          total={result?.total ?? 0}
          onPageChange={setPage}
          rowActions={(l) => (
            <RowMenu
              items={[
                { label: copy.menu.copy, onSelect: () => void handleCopy(l) },
                { label: copy.menu.edit, onSelect: () => setEditing(l) },
                { label: qrCopy.menu, onSelect: () => setQr(l) },
                { label: copy.menu.open, href: `${storefrontOrigin}${shortLinkPath(l.slug)}` },
                { label: copy.menu.delete, onSelect: () => setDeleting(l), destructive: true },
              ]}
            />
          )}
          empty={{ heading: copy.empty.heading }}
        />
      )}
      {editing ? (
        <LinkDialog
          link={editing === 'new' ? null : editing}
          origin={storefrontOrigin}
          onClose={() => setEditing(null)}
          onSaved={handleSaved}
        />
      ) : null}
      {qr ? (
        <LinkQrDialog
          name={qr.name}
          slug={qr.slug}
          url={`${storefrontOrigin}${shortLinkPath(qr.slug)}`}
          onClose={() => setQr(null)}
        />
      ) : null}
      {deleting ? (
        <ConfirmDialog
          tone="destructive"
          open
          onOpenChange={(open) => !open && setDeleting(null)}
          title={copy.deleteDialog.title(deleting.name)}
          body={copy.deleteDialog.body}
          confirmLabel={copy.deleteDialog.confirm}
          cancelLabel={copy.deleteDialog.cancel}
          onConfirm={handleDelete}
        />
      ) : null}
      {bulkDeleting ? (
        <ConfirmDialog
          tone="destructive"
          open
          onOpenChange={(open) => !open && setBulkDeleting(null)}
          title={copy.bulkDelete.title(bulkDeleting.ids.length)}
          body={copy.bulkDelete.body}
          confirmLabel={copy.bulkDelete.confirm}
          cancelLabel={copy.bulkDelete.cancel}
          onConfirm={handleBulkDelete}
        />
      ) : null}
    </PageBody>
  )
}
