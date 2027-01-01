'use client'

import { permissions } from '@commerce/core/permissions'
import { InfoIcon, Package, Plus } from '@commerce/ui/icons'
import { Alert, AlertDescription, AlertTitle } from '@commerce/ui/shadcn/alert'
import { Button } from '@commerce/ui/shadcn/button'
import { parseAsInteger, parseAsString, useQueryStates } from 'nuqs'
import { useState } from 'react'
import { toast } from 'sonner'
import EmptyState from '@/components/layout/empty-state'
import PageHeader from '@/components/layout/page-header'
import ResourceTable, { type ResourceColumnSpec } from '@/components/table/resource-table'
import { shippingPackagesContent } from '@/data/shipping-packages'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { useLoad } from '@/hooks/use-load'
import { usePermissions } from '@/hooks/use-permissions'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import { routes } from '@/lib/routes'
import DeletePackageDialog from './delete-package-dialog'
import PackageDialog from './package-dialog'
import type { SavedPackage } from './package-form'
import PackageNameCell from './package-name-cell'
import PackageRowMenu from './package-row-menu'
import { packageMatches } from './package-search'

const PER_PAGE = 10

/** The popup on screen; `key` starts its form afresh on every opening. */
type Popup = { kind: 'form' | 'delete'; saved: SavedPackage | null; open: boolean; key: number }

/**
 * Settings › Shipping & delivery › Packages (Figma "Settings · Packages v2"): every box, envelope
 * and soft package with its size, packing weight, cost and how many products use it. Each change
 * saves on its own (`shipping.packages.*`); the shipping page's save bar never touches packages.
 */
export default function PackagesPage() {
  // Hooks
  const copy = useCopy(shippingPackagesContent)
  const f = useFormat()
  const { hasPermission } = usePermissions()
  const [q, setQ] = useQueryStates({
    query: parseAsString.withDefault(''),
    page: parseAsInteger.withDefault(1),
  })
  const { data, failed, retry } = useLoad(() => api.shipping.packages.list())
  const [popup, setPopup] = useState<Popup | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)

  // Event handlers
  const handleOpen = (kind: Popup['kind'], saved: SavedPackage | null) =>
    setPopup((p) => ({ kind, saved, open: true, key: (p?.key ?? 0) + 1 }))
  const handlePopupOpen = (open: boolean) => setPopup((p) => (p ? { ...p, open } : p))

  /** Make main and Duplicate: the row waits, then the list is read again. */
  const handleRun = async (id: string, run: () => Promise<string>) => {
    setBusyId(id)
    try {
      toast.success(await run())
      retry()
    } catch (err) {
      toast.error(errorText(err, copy.done.failed))
    } finally {
      setBusyId(null)
    }
  }
  const handleMakeMain = (saved: SavedPackage) =>
    handleRun(saved.id, async () => {
      await api.shipping.packages.makeMain({ id: saved.id })
      return copy.done.madeMain(saved.name)
    })
  const handleDuplicate = (saved: SavedPackage) =>
    handleRun(saved.id, async () => {
      const added = await api.shipping.packages.duplicate({ id: saved.id })
      return copy.done.added(added.name)
    })

  // Render logic
  const packages = data?.packages ?? []
  const limit = data?.limit ?? 0
  const full = data !== null && packages.length >= limit
  const none = data !== null && packages.length === 0
  const canManage = hasPermission(permissions.SETTINGS_MANAGE)
  const rows = packages.filter((p) => packageMatches(p, copy.kinds[p.kind], q.query))
  const page = Math.min(Math.max(1, q.page), Math.max(1, Math.ceil(rows.length / PER_PAGE)))
  const columns: ResourceColumnSpec<SavedPackage>[] = [
    {
      id: 'name',
      title: copy.columns.name,
      hideable: false,
      minWidth: 14,
      render: (p) => <PackageNameCell saved={p} />,
    },
    {
      id: 'size',
      title: copy.columns.size,
      hideable: false,
      className: 'md:w-[8.25rem] max-md:hidden',
      render: (p) => (
        <span className="text-caption font-normal whitespace-nowrap">
          {copy.size(p.lengthCm, p.widthCm, p.heightCm)}
        </span>
      ),
    },
    {
      id: 'weight',
      title: copy.columns.weight,
      hideable: false,
      align: 'end',
      className: 'md:w-[7.5rem] max-md:hidden',
      render: (p) => copy.grams(f.number(p.weightGrams)),
    },
    {
      id: 'cost',
      title: copy.columns.cost,
      hideable: false,
      align: 'end',
      minWidth: 5.5,
      className: 'md:w-[5.5rem] max-md:hidden',
      render: (p) =>
        p.costPaise == null ? (
          <span className="text-muted-foreground">{copy.noCost}</span>
        ) : (
          f.money(p.costPaise)
        ),
    },
    {
      id: 'usedBy',
      title: copy.columns.usedBy,
      hideable: false,
      minWidth: 10.75,
      className: 'md:w-[10.75rem] md:pl-6 max-md:hidden',
      render: (p) => (
        <span className="flex flex-col">
          {copy.products(p.products)}
          {p.isMain ? (
            <span className="text-period text-muted-foreground">{copy.mainAlso}</span>
          ) : null}
        </span>
      ),
    },
  ]
  const add = (
    <Button
      onClick={() => handleOpen('form', null)}
      disabled={full}
      // The header's actions are as wide as they need; on a phone this one takes the whole row.
      className={none ? undefined : 'max-sm:w-screen max-sm:max-w-full'}
    >
      {none ? null : <Plus aria-hidden="true" />}
      {copy.add}
    </Button>
  )

  return (
    <>
      <PageHeader
        title={copy.title}
        summary={copy.intro}
        back={{ label: copy.back, href: routes.settings.shipping() }}
        actions={canManage && data && !none ? add : null}
      />
      {full && canManage ? (
        <Alert role="note">
          <InfoIcon aria-hidden="true" />
          <AlertTitle>{copy.full.title(limit)}</AlertTitle>
          <AlertDescription>{copy.full.body}</AlertDescription>
        </Alert>
      ) : null}
      {none ? (
        <EmptyState
          variant="page"
          icon={Package}
          heading={copy.empty.title}
          body={copy.empty.body}
          action={canManage ? add : null}
        />
      ) : (
        <ResourceTable
          resourceName={copy.resource}
          columns={columns}
          items={rows.slice((page - 1) * PER_PAGE, page * PER_PAGE)}
          getId={(p) => p.id}
          selectable={false}
          phoneRows
          loading={data === null && !failed}
          error={failed ? { heading: copy.loadFailed, onRetry: retry } : undefined}
          query={q.query}
          onQueryChange={(query) => setQ({ query: query || null, page: null })}
          page={page}
          perPage={PER_PAGE}
          total={rows.length}
          onPageChange={(next) => setQ({ page: next === 1 ? null : next })}
          rowActions={
            canManage
              ? (p) => (
                  <PackageRowMenu
                    saved={p}
                    full={full}
                    busy={busyId === p.id}
                    onEdit={() => handleOpen('form', p)}
                    onMakeMain={() => handleMakeMain(p)}
                    onDuplicate={() => handleDuplicate(p)}
                    onDelete={() => handleOpen('delete', p)}
                  />
                )
              : undefined
          }
          noResults={{
            heading: copy.noResults.title(q.query.trim()),
            body: copy.noResults.body,
            action: (
              <Button variant="outline" onClick={() => setQ({ query: null, page: null })}>
                {copy.noResults.clear}
              </Button>
            ),
          }}
        />
      )}
      {popup?.kind === 'form' ? (
        <PackageDialog
          key={popup.key}
          open={popup.open}
          onOpenChange={handlePopupOpen}
          saved={popup.saved}
          first={none}
          onSaved={retry}
        />
      ) : null}
      {popup?.kind === 'delete' && popup.saved ? (
        <DeletePackageDialog
          key={popup.key}
          open={popup.open}
          onOpenChange={handlePopupOpen}
          saved={popup.saved}
          others={packages.filter((p) => p.id !== popup.saved?.id)}
          onDeleted={retry}
        />
      ) : null}
    </>
  )
}
