'use client'

import { CheckIcon, Trash2 } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { Input } from '@commerce/ui/shadcn/input'
import type { ReactNode } from 'react'
import { menuEditorContent } from '@/data/menu-editor'
import type { MenuItem } from '@/data/menus'
import { useCopy } from '@/hooks/use-copy'
import LinkPicker from './link-picker'
import type { LinkOption } from './link-sources'
import type { ItemErrors } from './menu-item-check'

type MenuItemEditorProps = {
  item: MenuItem
  /** The title of the record picked in this visit, for the Link field. */
  pickedTitle?: string | undefined
  errors?: ItemErrors | undefined
  /** The drag handle, so a row being edited can still be moved. */
  grip: ReactNode
  autoFocus?: boolean
  onChange: (item: MenuItem, pickedTitle?: string) => void
  onDone: () => void
  onRemove: () => void
}

/**
 * Shopify's inline item editor: the row opens in place into Label and Link side by side, with a
 * tick to close it and a bin to remove the item. Choosing a link fills an empty label with the
 * link's title. Changes apply as they are typed; the page's save bar keeps or discards them.
 */
export default function MenuItemEditor({
  item,
  pickedTitle,
  errors,
  grip,
  autoFocus,
  onChange,
  onDone,
  onRemove,
}: MenuItemEditorProps) {
  // Hooks
  const copy = useCopy(menuEditorContent)

  // Event handlers
  const handlePick = (option: LinkOption) => {
    const next: MenuItem = { ...item, type: option.type, value: option.value }
    if (!option.value) delete next.value
    // The label fills itself only while it is empty, as in Shopify.
    if (!item.title.trim()) next.title = option.title
    onChange(next, option.type === 'url' ? undefined : option.title)
  }

  const handleClear = () => onChange({ ...item, type: 'url', value: '' })

  // Render logic
  const labelId = `menu-item-label-${item.id}`
  const linkId = `menu-item-link-${item.id}`
  const linkError =
    errors?.link === 'bad'
      ? copy.editor.linkBad
      : errors?.link === 'missing'
        ? copy.editor.linkMissing
        : null

  return (
    <div className="flex items-start gap-1 py-3 pr-3 pl-1">
      <div className="mt-7 flex shrink-0">{grip}</div>
      <div className="grid min-w-0 flex-1 grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-1">
          <label htmlFor={labelId} className="text-body text-foreground">
            {copy.editor.labelLabel}
          </label>
          <Input
            id={labelId}
            value={item.title}
            placeholder={copy.editor.labelPlaceholder}
            autoComplete="off"
            autoFocus={autoFocus}
            aria-invalid={errors?.label ? true : undefined}
            aria-describedby={errors?.label ? `${labelId}-error` : undefined}
            onChange={(e) => onChange({ ...item, title: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === 'Enter') onDone()
            }}
          />
          {errors?.label ? (
            <p id={`${labelId}-error`} className="text-caption text-destructive">
              {copy.editor.labelMissing}
            </p>
          ) : null}
        </div>
        <div className="flex min-w-0 flex-col gap-1">
          <label htmlFor={linkId} className="text-body text-foreground">
            {copy.editor.linkLabel}
          </label>
          <LinkPicker
            id={linkId}
            item={item}
            pickedTitle={pickedTitle}
            invalid={Boolean(linkError)}
            describedBy={linkError ? `${linkId}-error` : undefined}
            onPick={handlePick}
            onClear={handleClear}
          />
          {linkError ? (
            <p id={`${linkId}-error`} className="text-caption text-destructive">
              {linkError}
            </p>
          ) : null}
        </div>
      </div>
      <div className="mt-6 flex shrink-0 items-center gap-0.5">
        <Button type="button" variant="ghost" size="icon" onClick={onDone} aria-label={copy.done}>
          <CheckIcon className="size-4" />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          onClick={onRemove}
          aria-label={copy.removeItem(item.title)}
        >
          <Trash2 className="size-4" />
        </Button>
      </div>
    </div>
  )
}
