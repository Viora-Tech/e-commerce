'use client'

import type { AlternateKind, TemplateSection } from '@commerce/core/theme'
import { Button } from '@commerce/ui/shadcn/button'
import { Checkbox } from '@commerce/ui/shadcn/checkbox'
import { Dialog, DialogTitle } from '@commerce/ui/shadcn/dialog'
import { Spinner } from '@commerce/ui/shadcn/spinner'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import DialogContent from '@/components/layout/dialog-content'
import DialogFooter from '@/components/layout/dialog-footer'
import DialogHeader from '@/components/layout/dialog-header'
import { customizeContent } from '@/data/customize'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import {
  type CopyPlace,
  copyToPages,
  type PageRef,
  pageWords,
  undoCopyToPages,
} from '@/lib/customize-copy-to-pages'
import { useEditingThemeId, useOpenPage } from '@/lib/customize-theme-context'
import { KIND_ICONS } from '@/lib/template-kind-icons'
import SettingsSegmented from './settings-segmented'
import { editorPages } from './template-picker'

type CopyToPagesDialogProps = {
  section: TemplateSection
  name: string
  onClose: () => void
}

/** How long "Copied to 2 pages · Undo" stays: undoing means finding the button first. */
const UNDO_MS = 10_000

const idOf = (page: PageRef) => `${page.key}.${page.suffix}`

/**
 * `Copy "Diwali banner" to…` (Figma "Editor sidebars · Shopify copy", frame 88): the theme's other
 * pages with checkboxes, where the copy goes on them, and "Copy to 2 pages". The copies are
 * independent of this section and of each other; they wait for Save like any edit, and the toast
 * takes them back.
 */
export default function CopyToPagesDialog({ section, name, onClose }: CopyToPagesDialogProps) {
  // Hooks
  const copy = useCopy(customizeContent.copyToPages)
  const names = useCopy(customizeContent.templates.names)
  const defaults = useCopy(customizeContent.createDialog.defaultOf)
  const themeId = useEditingThemeId()
  const open = useOpenPage()
  const [pages, setPages] = useState<PageRef[] | null>(null)
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set())
  const [place, setPlace] = useState<CopyPlace>('top')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    let active = true
    api.themes.templates.list({ themeId }).then(
      (rows) => active && setPages(editorPages(rows)),
      () => active && setPages(editorPages([])),
    )
    return () => {
      active = false
    }
  }, [themeId])

  // Helpers
  const nameOf = (page: PageRef) =>
    page.suffix ? pageWords(page.suffix) : (defaults[page.key as AlternateKind] ?? names[page.key])

  // Event handlers
  const handleToggle = (id: string, on: boolean) =>
    setPicked((now) => {
      const next = new Set(now)
      if (on) next.add(id)
      else next.delete(id)
      return next
    })

  const handleCopy = async () => {
    const chosen = (pages ?? []).filter((p) => picked.has(idOf(p)))
    setBusy(true)
    try {
      const { done, full } = await copyToPages(themeId, section, chosen, place)
      if (full.length > 0) toast.error(copy.full(full.map(nameOf)))
      if (done.length > 0)
        toast.success(copy.copied(done.length), {
          duration: UNDO_MS,
          action: {
            label: copy.undo,
            onClick: () =>
              void undoCopyToPages(themeId, done).catch(() => toast.error(copy.failed)),
          },
        })
      onClose()
    } catch {
      toast.error(copy.failed)
    } finally {
      setBusy(false)
    }
  }

  // Render logic
  const others = (pages ?? []).filter((p) => !open || idOf(p) !== idOf(open))

  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent panel busy={busy} className="sm:max-w-[26rem]">
        <DialogHeader>
          <DialogTitle>{copy.title(name)}</DialogTitle>
        </DialogHeader>
        {/* Its own scroll area (a div: a fieldset will not scroll inside a flex column), so the
            "Place it" row and the buttons always sit below the last page. */}
        <div
          role="group"
          aria-label={copy.pages}
          className="flex max-h-[min(22rem,50dvh)] min-h-0 min-w-0 flex-1 flex-col overflow-y-auto overscroll-contain px-2 pb-2"
        >
          {pages === null ? <Spinner className="mx-auto my-6 size-5" /> : null}
          {others.map((page) => {
            const id = idOf(page)
            const Icon = KIND_ICONS[page.key]
            return (
              // biome-ignore lint/a11y/noLabelWithoutControl: the checkbox inside is the control.
              <label
                key={id}
                className="flex min-h-8 shrink-0 cursor-pointer items-center gap-2.5 rounded-md px-2 text-body text-foreground transition-colors duration-150 hover:bg-muted/60 motion-reduce:transition-none"
              >
                <Checkbox
                  checked={picked.has(id)}
                  onCheckedChange={(on) => handleToggle(id, on === true)}
                />
                <Icon
                  aria-hidden
                  weight="regular"
                  className="size-4 shrink-0 text-muted-foreground"
                />
                <span className="min-w-0 truncate">{nameOf(page)}</span>
              </label>
            )
          })}
        </div>
        <div className="flex shrink-0 items-center justify-between gap-3 border-t px-4 py-3">
          <span className="text-caption font-medium text-foreground">{copy.place}</span>
          <SettingsSegmented<CopyPlace>
            label={copy.place}
            hideLabel
            fill={false}
            options={[
              { value: 'top', label: copy.top },
              { value: 'end', label: copy.end },
            ]}
            value={place}
            onChange={setPlace}
          />
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            {copy.cancel}
          </Button>
          <Button
            type="button"
            loading={busy}
            disabled={picked.size === 0 || busy}
            onClick={() => void handleCopy()}
          >
            {copy.confirm(picked.size)}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
