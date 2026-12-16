'use client'

import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Bookmark,
  Clipboard,
  ClipboardPaste,
  Copy,
  Eye,
  EyeOff,
  editorGlyphs,
  Pencil,
  Trash2,
} from '@commerce/ui/icons'
import {
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
} from '@commerce/ui/shadcn/dropdown-menu'
import type { RefObject } from 'react'
import { customizeContent } from '@/data/customize'
import { useCopy } from '@/hooks/use-copy'
import { modKey } from '@/lib/assistant-events'
import { ROW_KEYS } from '@/lib/customize-shortcuts'

const PageIcon = editorGlyphs.page

type SectionRowMenuProps = {
  hidden: boolean
  /** The rename box, focused when the menu closes after Rename. */
  nameInput: RefObject<HTMLInputElement | null>
  onRename: () => void
  onToggleHidden: () => void
  /** Left out: the row cannot do it now, so the menu does not offer it. */
  onDuplicate?: (() => void) | undefined
  onCopy?: (() => void) | undefined
  onPaste?: (() => void) | undefined
  onMoveUp?: (() => void) | undefined
  onMoveDown?: (() => void) | undefined
  onMoveOut?: (() => void) | undefined
  moveOutLabel?: string | undefined
  onCopyToPages?: (() => void) | undefined
  onSaveAsSection?: (() => void) | undefined
  onRemove?: (() => void) | undefined
}

/**
 * A Layers row's menu, from its ⋯ button or a right-click (Figma "Editor sidebars · Shopify copy",
 * frame 53): Rename, Duplicate, Copy and Paste after; under a line Move up, Move down, Hide (and
 * our own Move out, Copy to another page and Save for reuse); then Remove in red. Each item shows its keys.
 */
export default function SectionRowMenu({
  hidden,
  nameInput,
  onRename,
  onToggleHidden,
  onDuplicate,
  onCopy,
  onPaste,
  onMoveUp,
  onMoveDown,
  onMoveOut,
  moveOutLabel,
  onCopyToPages,
  onSaveAsSection,
  onRemove,
}: SectionRowMenuProps) {
  // Hooks
  const copy = useCopy(customizeContent.tree)
  const toolbar = useCopy(customizeContent.toolbar)

  // Render logic
  const mod = modKey()
  return (
    <DropdownMenuContent
      align="start"
      side="right"
      // As tall as the screen allows, so Remove at the end shows without scrolling.
      className="max-h-(--available-height) min-w-56"
      // After Rename the menu hands focus to the new name input, not
      // back to its trigger (which a blur would read as "done").
      finalFocus={() => nameInput.current ?? true}
    >
      <DropdownMenuItem onClick={onRename}>
        <Pencil aria-hidden />
        {copy.rename}
        <DropdownMenuShortcut aria-hidden>{ROW_KEYS.rename()}</DropdownMenuShortcut>
      </DropdownMenuItem>
      {onDuplicate ? (
        <DropdownMenuItem onClick={onDuplicate}>
          <Copy aria-hidden />
          {copy.duplicateItem}
          <DropdownMenuShortcut aria-hidden>{ROW_KEYS.duplicate(mod)}</DropdownMenuShortcut>
        </DropdownMenuItem>
      ) : null}
      {onCopy ? (
        <DropdownMenuItem onClick={onCopy}>
          <Clipboard aria-hidden />
          {toolbar.copy}
          <DropdownMenuShortcut aria-hidden>{ROW_KEYS.copy(mod)}</DropdownMenuShortcut>
        </DropdownMenuItem>
      ) : null}
      {onPaste ? (
        <DropdownMenuItem onClick={onPaste}>
          <ClipboardPaste aria-hidden />
          {copy.pasteAfter}
          <DropdownMenuShortcut aria-hidden>{ROW_KEYS.paste(mod)}</DropdownMenuShortcut>
        </DropdownMenuItem>
      ) : null}
      <DropdownMenuSeparator />
      {onMoveUp ? (
        <DropdownMenuItem onClick={onMoveUp}>
          <ArrowUp aria-hidden />
          {copy.moveUpItem}
          <DropdownMenuShortcut aria-hidden>{ROW_KEYS.moveUp()}</DropdownMenuShortcut>
        </DropdownMenuItem>
      ) : null}
      {onMoveDown ? (
        <DropdownMenuItem onClick={onMoveDown}>
          <ArrowDown aria-hidden />
          {copy.moveDownItem}
          <DropdownMenuShortcut aria-hidden>{ROW_KEYS.moveDown()}</DropdownMenuShortcut>
        </DropdownMenuItem>
      ) : null}
      {onMoveOut && moveOutLabel ? (
        <DropdownMenuItem onClick={onMoveOut}>
          <ArrowLeft aria-hidden />
          {copy.moveOut(moveOutLabel)}
        </DropdownMenuItem>
      ) : null}
      <DropdownMenuItem onClick={onToggleHidden}>
        {hidden ? <Eye aria-hidden /> : <EyeOff aria-hidden />}
        {hidden ? toolbar.show : toolbar.hide}
        <DropdownMenuShortcut aria-hidden>{ROW_KEYS.hide(mod)}</DropdownMenuShortcut>
      </DropdownMenuItem>
      {onCopyToPages ? (
        <DropdownMenuItem onClick={onCopyToPages}>
          <PageIcon aria-hidden />
          {copy.copyToPages}
        </DropdownMenuItem>
      ) : null}
      {onSaveAsSection ? (
        <DropdownMenuItem onClick={onSaveAsSection}>
          <Bookmark aria-hidden />
          {copy.saveAsSection}
        </DropdownMenuItem>
      ) : null}
      {onRemove ? (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onClick={onRemove}>
            <Trash2 aria-hidden />
            {copy.removeItem}
            <DropdownMenuShortcut aria-hidden>{ROW_KEYS.remove()}</DropdownMenuShortcut>
          </DropdownMenuItem>
        </>
      ) : null}
    </DropdownMenuContent>
  )
}
