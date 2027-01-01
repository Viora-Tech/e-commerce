'use client'

import { Trash2 } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { Field, FieldLabel } from '@commerce/ui/shadcn/field'
import { Input } from '@commerce/ui/shadcn/input'
import { appendNode, findNode, removeNode, replaceNode } from '@commerce/ui/sortable/tree'
import { useState } from 'react'
import { toast } from 'sonner'
import DataCard from '@/components/layout/data-card'
import PageBody from '@/components/layout/page-body'
import PageHeader from '@/components/layout/page-header'
import SaveBar from '@/components/layout/save-bar'
import { menuEditorContent } from '@/data/menu-editor'
import { type MenuItem, menusContent } from '@/data/menus'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { useRouter } from '@/lib/navigation'
import { routes } from '@/lib/routes'
import DeleteMenuDialog from './delete-menu-dialog'
import LinkCheckBanner from './link-check-banner'
import { useLinkProblems } from './link-problems'
import {
  checkableItems,
  checkItem,
  type ItemErrors,
  invalidItems,
  tidyItem,
} from './menu-item-check'
import MenuTree from './menu-tree'
import type { MenuPlacement } from './placements'

type MenuEditorProps = {
  menu: { id: string; title: string; handle: string; items: MenuItem[] }
  /** Where the storefront renders this menu, for the summary line. */
  placements: MenuPlacement[]
}

type Draft = { title: string; items: MenuItem[] }

const snapshot = (draft: Draft) => JSON.stringify(draft)

/** Every link in the menu, nested ones included. */
const countLinks = (items: MenuItem[]): number =>
  items.reduce((n, item) => n + 1 + countLinks(item.children ?? []), 0)

const without = <K, V>(map: ReadonlyMap<K, V>, key: K) => {
  const next = new Map(map)
  next.delete(key)
  return next
}

/**
 * One menu, laid out like Shopify's menu page: the name card, then the items as separate cards
 * in a tree. Adding or editing an item opens it in place (Label and Link); every change shows
 * the save bar, which saves the whole menu or discards back to the last save.
 */
export default function MenuEditor({ menu, placements }: MenuEditorProps) {
  // Hooks
  const copy = useCopy(menusContent)
  const page = useCopy(menuEditorContent)
  const router = useRouter()
  const [draft, setDraft] = useState<Draft>({ title: menu.title, items: menu.items })
  const [saved, setSaved] = useState(() => snapshot({ title: menu.title, items: menu.items }))
  const [saving, setSaving] = useState(false)
  const [editing, setEditing] = useState<string[]>([])
  const [focusId, setFocusId] = useState<string | null>(null)
  const [errors, setErrors] = useState<ReadonlyMap<string, ItemErrors>>(new Map())
  const [pickedTitles, setPickedTitles] = useState<ReadonlyMap<string, string>>(new Map())
  const [removing, setRemoving] = useState(false)
  const problems = useLinkProblems(checkableItems(draft.items).map(tidyItem))

  // Event handlers
  const handleSave = async () => {
    const invalid = invalidItems(draft.items)
    if (invalid.size > 0) {
      setErrors(invalid)
      setEditing((prev) => [...new Set([...prev, ...invalid.keys()])])
      toast.error(page.saveBlocked)
      return
    }
    setSaving(true)
    try {
      const items = draft.items.map(tidyItem)
      const row = await api.navigation.save({
        id: menu.id,
        title: draft.title.trim() || menu.title,
        handle: menu.handle,
        items,
      })
      const next = { title: row?.title ?? draft.title, items: row?.items ?? items }
      setDraft(next)
      setSaved(snapshot(next))
      setEditing([])
      setErrors(new Map())
      toast.success(copy.editor.saved)
    } catch {
      toast.error(copy.editor.failed)
    } finally {
      setSaving(false)
    }
  }

  const handleDiscard = () => {
    setDraft(JSON.parse(saved) as Draft)
    setEditing([])
    setErrors(new Map())
    setPickedTitles(new Map())
  }

  const handleItemsChange = (items: MenuItem[]) => setDraft((prev) => ({ ...prev, items }))

  const handleAdd = (parentId: string | null) => {
    const item: MenuItem = { id: crypto.randomUUID(), title: '', type: 'url', value: '' }
    setDraft((prev) => ({ ...prev, items: appendNode(prev.items, item, parentId) }))
    setEditing((prev) => [...prev, item.id])
    setFocusId(item.id)
  }

  const handleEdit = (id: string) => {
    setEditing((prev) => (prev.includes(id) ? prev : [...prev, id]))
    setFocusId(id)
  }

  const handleItemChange = (item: MenuItem, pickedTitle?: string) => {
    setDraft((prev) => ({ ...prev, items: replaceNode(prev.items, item) }))
    setPickedTitles((prev) => {
      const next = new Map(prev)
      if (pickedTitle) next.set(item.id, pickedTitle)
      else next.delete(item.id)
      return next
    })
    // A field fixed since the last Done clears its message.
    if (errors.has(item.id)) {
      const left = checkItem(item)
      setErrors((prev) => (left ? new Map(prev).set(item.id, left) : without(prev, item.id)))
    }
  }

  const handleDone = (id: string) => {
    const item = findNode(draft.items, id)
    const problem = item ? checkItem(item) : null
    if (problem) {
      setErrors((prev) => new Map(prev).set(id, problem))
      return
    }
    setErrors((prev) => without(prev, id))
    setEditing((prev) => prev.filter((e) => e !== id))
  }

  const handleRemove = (id: string) => {
    setDraft((prev) => ({ ...prev, items: removeNode(prev.items, id) }))
    setEditing((prev) => prev.filter((e) => e !== id))
    setErrors((prev) => without(prev, id))
  }

  // Render logic
  const dirty = snapshot(draft) !== saved
  const where = copy.usedInJoin(placements.map((p) => copy.where[p]))

  return (
    <PageBody width="form">
      <PageHeader
        title={draft.title.trim() || menu.title}
        summary={copy.editor.summary(countLinks(draft.items), where)}
        back={{ label: copy.editor.back, href: routes.content.menus() }}
        actions={
          <Button type="button" variant="outline" onClick={() => setRemoving(true)}>
            <Trash2 aria-hidden="true" />
            {copy.editor.deleteMenu}
          </Button>
        }
      />
      <DataCard bodyClassName="flex flex-col gap-2">
        <Field>
          <FieldLabel htmlFor="menu-title">{page.nameLabel}</FieldLabel>
          <Input
            id="menu-title"
            value={draft.title}
            onChange={(e) => setDraft((prev) => ({ ...prev, title: e.target.value }))}
          />
        </Field>
        <p className="text-body text-muted-foreground">{page.handleLine(menu.handle)}</p>
      </DataCard>
      {/* overflow-visible: the link picker floats out of the card, as Shopify's does. */}
      <DataCard title={page.itemsHeading} subtitle={copy.editor.hint} className="overflow-visible">
        <div className="flex flex-col gap-1">
          <LinkCheckBanner count={problems.size} />
          <MenuTree
            items={draft.items}
            onChange={handleItemsChange}
            editing={editing}
            focusId={focusId}
            errors={errors}
            pickedTitles={pickedTitles}
            onEdit={handleEdit}
            onItemChange={handleItemChange}
            onDone={handleDone}
            onRemove={handleRemove}
            onAdd={handleAdd}
            problems={problems}
          />
        </div>
      </DataCard>
      <SaveBar
        open={dirty}
        message={copy.editor.unsaved}
        saveLabel={copy.editor.save}
        discardLabel={copy.editor.discard}
        onSave={handleSave}
        onDiscard={handleDiscard}
        saving={saving}
      />
      {removing ? (
        <DeleteMenuDialog
          menu={{
            id: menu.id,
            title: menu.title,
            handle: menu.handle,
            itemCount: countLinks(menu.items),
            updatedAt: new Date(),
          }}
          onClose={() => setRemoving(false)}
          onDeleted={() => router.push(routes.content.menus())}
        />
      ) : null}
    </PageBody>
  )
}
