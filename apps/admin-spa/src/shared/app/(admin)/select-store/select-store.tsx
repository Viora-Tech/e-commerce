'use client'

import { ArrowRight, Plus, Store } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { Card, CardContent } from '@commerce/ui/shadcn/card'
import { Spinner } from '@commerce/ui/shadcn/spinner'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import EmptyState from '@/components/layout/empty-state'
import Link from '@/components/layout/link'
import PageBody from '@/components/layout/page-body'
import PageHeader from '@/components/layout/page-header'
import { authContent } from '@/data/auth'
import { errorText } from '@/lib/api-errors'
import { authClient } from '@/lib/auth-client'
import { routes } from '@/lib/routes'

type StoreOption = { id: string; name: string; slug: string }

type SelectStoreProps = {
  stores: StoreOption[]
  /** When true and the member belongs to exactly one store, pick it immediately instead of
   *  waiting for a click - used by the layout's "no active store" fallback. */
  autoSelect?: boolean
}

const copy = authContent.selectStore

/**
 * Where a pick lands: the layout's fallback stands in for the page that was asked for (an App
 * Store Install link, say), so it reloads that page; the Choose a store page goes home. On the
 * install page the pick is the store choice too (`&store=`), so it is not asked twice.
 */
function landingFor(autoSelect: boolean, storeId: string): string {
  if (!autoSelect) return '/'
  const url = new URL(window.location.href)
  if (url.pathname === INSTALL_PATH) url.searchParams.set('store', storeId)
  return url.toString()
}

const INSTALL_PATH = new URL(routes.apps.install('x'), 'http://admin').pathname

/** Sets the active organization and lands on `to`; on failure, surfaces the error and
 *  lets the caller re-enable its controls. Module-scope so both the auto-select effect and the
 *  click handler share one implementation without one calling the other out of hook order. */
async function pickStore(id: string, setBusyId: (id: string | null) => void, to: string) {
  setBusyId(id)
  try {
    const { error } = await authClient.organization.setActive({ organizationId: id })
    if (error) throw new Error(error.message ?? copy.switchFailed)
    // A full load, so client caches (permissions, lists) start fresh for the new store.
    window.location.assign(to)
  } catch (err) {
    toast.error(errorText(err, copy.switchFailed))
    setBusyId(null)
  }
}

export default function SelectStore({ stores, autoSelect = false }: SelectStoreProps) {
  // Hooks
  const [busyId, setBusyId] = useState<string | null>(null)
  const autoPicked = useRef(false)
  useEffect(() => {
    // A single store and no active one yet: pick it without waiting for a click.
    const soleStoreId = autoSelect && stores.length === 1 ? (stores[0]?.id ?? null) : null
    if (soleStoreId && !autoPicked.current) {
      autoPicked.current = true
      pickStore(soleStoreId, setBusyId, landingFor(autoSelect, soleStoreId))
    }
  }, [autoSelect, stores])

  // Event handlers
  const handlePick = (id: string) => pickStore(id, setBusyId, landingFor(autoSelect, id))

  // Early returns
  if (autoSelect && stores.length === 1) {
    return (
      <PageBody width="narrow">
        <div className="flex items-center justify-center gap-2 py-16 text-body text-muted-foreground">
          <Spinner />
          {copy.opening}
        </div>
      </PageBody>
    )
  }

  return (
    // Full width (owner, 28 Nov 2026): the narrow column cut store names to "Claw …".
    <PageBody>
      <PageHeader title={copy.title} />
      {stores.length === 0 ? (
        <Card>
          <EmptyState icon={Store} heading={copy.empty.heading} body={copy.empty.body} />
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {stores.map((s) => (
            <Card key={s.id}>
              <CardContent className="flex items-center gap-4">
                <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-primary-soft text-primary">
                  <Store className="size-5" />
                </span>
                <div className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-card-title">{s.name}</span>
                  <span className="text-caption text-muted-foreground-soft">{s.slug}</span>
                </div>
                <Button
                  loading={busyId === s.id}
                  type="button"
                  disabled={busyId !== null}
                  onClick={() => handlePick(s.id)}
                >
                  {copy.open(s.name)}
                  <ArrowRight />
                </Button>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
      <Button
        type="button"
        variant="outline"
        className="self-start"
        nativeButton={false}
        render={<Link href="/onboarding" />}
      >
        <Plus />
        {copy.createAnother}
      </Button>
    </PageBody>
  )
}
