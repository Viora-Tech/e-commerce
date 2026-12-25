'use client'

import { blockListKeys } from '@commerce/blocks/section-blocks'
import { SINGLE_SECTIONS, type TemplateSection } from '@commerce/core/theme'
import { ancestors, isHidden, type NodeId, storedOf } from '@commerce/editor-core'
import { ChevronDown, ChevronRight, Eye, EyeOff, MoreHorizontal } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import { Button } from '@commerce/ui/shadcn/button'
import { DropdownMenu, DropdownMenuTrigger } from '@commerce/ui/shadcn/dropdown-menu'
import { Input } from '@commerce/ui/shadcn/input'
import { type ReactNode, useRef, useState } from 'react'
import { customizeContent } from '@/data/customize'
import { ownEditorContent } from '@/data/own-editor'
import { useCopy } from '@/hooks/use-copy'
import {
  CHROME_FOCUS,
  CHROME_ROW,
  CHROME_ROW_HOVER,
  CHROME_ROW_SELECTED,
  CHROME_ROW_SELECTED_BUTTON,
} from '@/lib/customize-chrome'
import { withAllProducts } from '@/lib/customize-row-detail'
import { useStoreMenus } from '@/lib/customize-store-menus'
import { useLiquidBlocks } from '@/lib/customize-theme-context'
import { rowLabel } from '@/lib/own-editor/layers'
import { useEditor, useEditorValue, useNode, useOwnConfig } from '@/lib/own-editor/use-editor'
import CopyToPagesDialog from '../customize/copy-to-pages-dialog'
import SectionIcon from '../customize/section-icon'
import SectionRowMenu from '../customize/section-row-menu'
import OwnAddMenu from './own-add-menu'
import OwnItemRows from './own-item-rows'
import OwnLayerList from './own-layer-list'

type OwnLayerRowProps = {
  id: NodeId
  depth: number
  /** The drag grip (from the sortable list). */
  handle: ReactNode
  dragging: boolean
}

/**
 * One Layers row: a section or block with its icon and name. Click selects (the canvas scrolls
 * to it), hover outlines it on the page, the eye hides it, ⋯ opens the same row menu as the Puck
 * editor (Rename, Duplicate, Hide, Remove). A row with blocks folds open to show them and an
 * "Add block" row.
 */
export default function OwnLayerRow({ id, depth, handle, dragging }: OwnLayerRowProps) {
  // Hooks
  const editor = useEditor()
  const config = useOwnConfig()
  const copy = useCopy(ownEditorContent.layers)
  const tree = useCopy(customizeContent.tree)
  const storeMenus = useStoreMenus()
  const node = useNode(id)
  const selected = useEditorValue((s) => s.selected === id)
  const hovered = useEditorValue((s) => s.hovered === id)
  // A block inside picked on the page: this row opens to show it.
  const holdsSelection = useEditorValue(
    (s, e) => s.selected !== null && s.selected !== id && ancestors(e.doc, s.selected).includes(id),
  )
  const { setFocus } = useLiquidBlocks()
  const [open, setOpen] = useState(false)
  const [renaming, setRenaming] = useState(false)
  const [copying, setCopying] = useState(false)
  // Its place among its neighbours, for Move up / Move down.
  const place = useEditorValue((_, e) => {
    const n = e.node(id)
    const list = n ? (e.node(n.parent)?.slots[n.slot] ?? []) : []
    return `${list.indexOf(id)}/${list.length}`
  })
  const nameInput = useRef<HTMLInputElement>(null)

  // Event handlers
  const handleRename = (value: string) => {
    setRenaming(false)
    const next = value.trim()
    const label = config.labelOf(node?.type ?? '')
    editor.setSettings(
      id,
      { _name: next && next !== label ? next : undefined },
      { label: 'rename' },
    )
  }
  const handleSelect = () => {
    editor.select(id)
    setFocus(null)
  }
  const handleMove = (by: number) => {
    const n = editor.node(id)
    const list = n ? (editor.node(n.parent)?.slots[n.slot] ?? []) : []
    if (n) editor.move(id, n.parent, n.slot, list.indexOf(id) + by)
  }
  const handleAdd = (slot: string, type: string) => {
    const at = editor.node(id)?.slots[slot]?.length ?? 0
    const added = editor.insert(id, slot, at, { type, props: config.defaultsOf(type) })
    setOpen(true)
    editor.select(added)
  }

  // Early returns
  if (!node) return null

  // Render logic
  const { name, detail } = rowLabel(
    editor.doc,
    id,
    config.labelOf,
    storeMenus?.menus,
    withAllProducts(storeMenus?.collections, tree.allProducts),
  )
  const hidden = isHidden(node)
  const locked = SINGLE_SECTIONS.has(node.type)
  const slots = Object.keys(node.slots)
  const lists = node.shape === 'puck' ? blockListKeys(config.puckFieldsOf(node.type)) : []
  const foldable = slots.length > 0 || lists.length > 0
  const expanded = open || holdsSelection
  const [at, count] = place.split('/').map(Number) as [number, number]
  // A page section (not a header or footer one) can be copied to the theme's other pages.
  const onPage = node.shape === 'puck' && editor.doc.parts.main === node.parent
  return (
    <div className={cn(dragging && 'opacity-60')}>
      <div
        className={cn(
          CHROME_ROW,
          'group gap-1 pr-1',
          selected ? CHROME_ROW_SELECTED : CHROME_ROW_HOVER,
          hovered && !selected && 'bg-muted/60',
          hidden && !selected && 'text-muted-foreground',
        )}
        style={{ paddingLeft: `${depth * 0.75}rem` }}
        onPointerEnter={() => editor.hover(id)}
        onPointerLeave={() => editor.hover(null)}
      >
        {handle}
        {foldable ? (
          <Button
            variant="ghost"
            size="icon-sm"
            className={cn('size-6 rounded-md', selected && CHROME_ROW_SELECTED_BUTTON)}
            aria-label={copy.toggle(name)}
            aria-expanded={expanded}
            onClick={() => setOpen((v) => !v)}
          >
            {expanded ? <ChevronDown aria-hidden /> : <ChevronRight aria-hidden />}
          </Button>
        ) : (
          <span className="size-6 shrink-0" />
        )}
        {renaming ? (
          <Input
            ref={nameInput}
            autoFocus
            defaultValue={name}
            className="h-7 flex-1 text-caption"
            onBlur={(e) => handleRename(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleRename(e.currentTarget.value)
              if (e.key === 'Escape') setRenaming(false)
            }}
          />
        ) : (
          <Button
            variant="ghost"
            className={cn(
              CHROME_FOCUS,
              'h-8 min-w-0 flex-1 justify-start gap-2 px-1 font-normal hover:bg-transparent',
              selected && 'text-background hover:text-background',
            )}
            onClick={handleSelect}
            onDoubleClick={() => setRenaming(true)}
          >
            <SectionIcon type={node.type} className="size-4 shrink-0" />
            <span className={cn('truncate', hidden && 'line-through')}>
              {name}
              {detail ? (
                <span
                  className={cn(
                    'font-normal italic',
                    selected ? 'text-background/70' : 'text-muted-foreground',
                  )}
                >
                  {' '}
                  – {detail}
                </span>
              ) : null}
            </span>
          </Button>
        )}
        <Button
          variant="ghost"
          size="icon-sm"
          className={cn(
            'size-6 rounded-md opacity-0 group-hover:opacity-100 focus-visible:opacity-100',
            (hidden || selected) && 'opacity-100',
            selected && CHROME_ROW_SELECTED_BUTTON,
          )}
          aria-label={hidden ? copy.show : copy.hide}
          title={hidden ? copy.show : copy.hide}
          onClick={() => editor.toggleHidden(id)}
        >
          {hidden ? <EyeOff aria-hidden /> : <Eye aria-hidden />}
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                variant="ghost"
                size="icon-sm"
                className={cn('size-6 rounded-md', selected && CHROME_ROW_SELECTED_BUTTON)}
                aria-label={copy.more(name)}
                title={copy.more(name)}
              >
                <MoreHorizontal aria-hidden />
              </Button>
            }
          />
          <SectionRowMenu
            hidden={hidden}
            nameInput={nameInput}
            onRename={() => setRenaming(true)}
            onToggleHidden={() => editor.toggleHidden(id)}
            onDuplicate={locked ? undefined : () => editor.select(editor.duplicate(id))}
            onMoveUp={at > 0 ? () => handleMove(-1) : undefined}
            onMoveDown={at < count - 1 ? () => handleMove(1) : undefined}
            onCopyToPages={onPage && !locked ? () => setCopying(true) : undefined}
            onRemove={locked ? undefined : () => editor.remove(id)}
          />
        </DropdownMenu>
      </div>
      {copying ? (
        <CopyToPagesDialog
          section={storedOf(editor.doc, id) as unknown as TemplateSection}
          name={name}
          onClose={() => setCopying(false)}
        />
      ) : null}
      {foldable && expanded ? (
        <div className="flex flex-col gap-0.5 pt-0.5">
          {lists.length > 0 ? <OwnItemRows id={id} /> : null}
          {slots.map((slot) => (
            <div key={slot}>
              <OwnLayerList parent={id} slot={slot} depth={depth + 1} />
              {node.shape === 'puck' ? (
                <OwnAddMenu
                  label={copy.addBlock}
                  choices={config.blockChoices(node.type, slot)}
                  onPick={(type) => handleAdd(slot, type)}
                  depth={depth + 2}
                />
              ) : null}
            </div>
          ))}
        </div>
      ) : null}
    </div>
  )
}
