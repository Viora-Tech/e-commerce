'use client'

import { slugify } from '@commerce/core/catalog'
import { ChevronDown, ChevronUpIcon, Trash2 } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { useState } from 'react'
import { toast } from 'sonner'
import ActionMenu from '@/components/layout/action-menu'
import ConfirmDialog from '@/components/layout/confirm-dialog'
import Link from '@/components/layout/link'
import { onlineStoreContent } from '@/data/online-store'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import { useRouter } from '@/lib/navigation'
import { routes } from '@/lib/routes'

/** What Duplicate copies from the page as saved. */
type SavedPage = {
  id: string
  title: string
  handle: string
  body: unknown
  seoTitle: string | null
  seoDescription: string | null
  templateSuffix: string | null
  publishedAt: Date | string | null
}

type PageFormBarProps = {
  page: SavedPage
  /** The live address, for View; none while the page is hidden. */
  liveHref: string | null
  /** The pages above and below this one in the list (newest first), for the arrows. */
  neighbours: { previous: string | null; next: string | null }
}

/**
 * The right of Shopify's page bar: Duplicate (a hidden copy, opened at once), View (the live
 * page), More actions ▾ with Delete page, and the previous and next page arrows.
 */
export default function PageFormBar({ page, liveHref, neighbours }: PageFormBarProps) {
  // Hooks
  const { form: copy } = useCopy(onlineStoreContent)
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [deleting, setDeleting] = useState(false)

  // Event handlers
  const handleDuplicate = async () => {
    setBusy(true)
    try {
      const title = copy.copyTitle(page.title)
      const created = await api.pages.create({
        title,
        handle: `${slugify(page.handle) || 'page'}-copy-${Date.now().toString(36)}`,
        templateSuffix: page.templateSuffix,
      })
      if (!created) throw new Error(copy.failed)
      await api.pages.update({
        id: created.id,
        body: (page.body as Record<string, unknown> | null) ?? null,
        seoTitle: page.seoTitle,
        seoDescription: page.seoDescription,
        visible: false,
      })
      toast.success(copy.duplicated)
      router.push(routes.onlineStore.page(created.id))
    } catch (err) {
      toast.error(errorText(err, copy.failed))
    } finally {
      setBusy(false)
    }
  }

  const handleDelete = async () => {
    try {
      await api.pages.delete({ id: page.id })
      toast.success(copy.deleted)
      router.push(routes.onlineStore.pages())
    } catch (err) {
      toast.error(errorText(err, copy.failed))
      throw err
    }
  }

  // Render logic
  const arrow = (id: string | null, label: string, up: boolean) => {
    const Icon = up ? ChevronUpIcon : ChevronDown
    return id ? (
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={label}
        title={label}
        nativeButton={false}
        render={<Link href={routes.onlineStore.page(id)} />}
      >
        <Icon aria-hidden="true" />
      </Button>
    ) : (
      <Button variant="ghost" size="icon-sm" aria-label={label} title={label} disabled>
        <Icon aria-hidden="true" />
      </Button>
    )
  }

  return (
    <>
      <Button variant="outline" size="sm" loading={busy} disabled={busy} onClick={handleDuplicate}>
        {copy.duplicate}
      </Button>
      {liveHref ? (
        <Button
          variant="outline"
          size="sm"
          nativeButton={false}
          render={<a href={liveHref} target="_blank" rel="noreferrer" />}
        >
          {copy.view}
        </Button>
      ) : null}
      <ActionMenu
        label={copy.moreActions}
        trigger="button"
        buttonSize="sm"
        align="end"
        items={[
          {
            label: copy.deletePage,
            icon: Trash2,
            destructive: true,
            hidden: page.handle === 'home',
            onSelect: () => setDeleting(true),
          },
        ]}
      />
      <span className="flex items-center">
        {arrow(neighbours.previous, copy.previous, true)}
        {arrow(neighbours.next, copy.next, false)}
      </span>
      <ConfirmDialog
        tone="destructive"
        open={deleting}
        onOpenChange={setDeleting}
        title={copy.deleteTitle(page.title)}
        body={copy.deleteBody}
        confirmLabel={copy.deleteConfirm}
        cancelLabel={copy.cancel}
        onConfirm={handleDelete}
      />
    </>
  )
}
