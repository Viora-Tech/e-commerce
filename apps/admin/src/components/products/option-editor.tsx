'use client'

import { Button } from '@commerce/ui/shadcn/button'
import { Field, FieldLabel } from '@commerce/ui/shadcn/field'
import { Input } from '@commerce/ui/shadcn/input'
import { type KeyboardEvent, type ReactNode, useId, useState } from 'react'
import SuggestInput from '@/components/fields/suggest-input'
import SortableStack from '@/components/layout/sortable-stack'
import { reorderLabels } from '@/data/common'
import { productFormContent } from '@/data/product-form'
import { useCopy } from '@/hooks/use-copy'
import type { Facets, OptionRow } from './form-state'
import OptionValueRow from './option-value-row'
import { addValue, sameValue } from './option-values'

type OptionEditorProps = {
  /** Position among the options, for field ids. */
  index: number
  option: OptionRow
  /** Names the product's other options already use, not offered again. */
  otherNames: string[]
  /** Option names and values the store's other products use, offered first. */
  storeOptions: Facets['options']
  onName: (name: string) => void
  /** Adds, removes or reorders values (a removal may ask first when it drops stock). */
  onValues: (values: string[]) => void
  /** Renames one value in place, carrying its variants over. */
  onRename: (from: string, to: string) => void
  /** The drag grip that reorders the options. */
  handle: ReactNode
  onRemove: () => void
  /** Folds the editor back into its chip. */
  onDone: () => void
}

type VariantsCopy = (typeof productFormContent)['variants']

/** Common values for a well-known option name; custom names get none. */
function presetValues(copy: VariantsCopy, name: string): readonly string[] {
  const key = name.trim().toLowerCase()
  const presets = copy.optionValueSuggestions
  if (/colou?r/.test(key)) return presets.colour
  if (key.startsWith('pack')) return presets.packSize
  const known = Object.keys(presets) as (keyof typeof presets)[]
  const match = known.find((k) => k.toLowerCase() === key)
  return match ? presets[match] : []
}

/** Case-insensitive union, first spelling wins, order kept. */
function union(...lists: (readonly string[])[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const value of lists.flat()) {
    const key = value.trim().toLowerCase()
    if (!key || seen.has(key)) continue
    seen.add(key)
    out.push(value)
  }
  return out
}

/** Values the store already uses for this option name, then the common ones. */
function valueSuggestions(copy: VariantsCopy, store: Facets['options'], name: string): string[] {
  const key = name.trim().toLowerCase()
  const used = store.find((o) => o.name.toLowerCase() === key)?.values ?? []
  return union(used, presetValues(copy, name))
}

/** Option names the store uses, then the common ones, minus names this product already has. */
function nameSuggestions(copy: VariantsCopy, store: Facets['options'], taken: string[]): string[] {
  const own = new Set(taken.map((n) => n.trim().toLowerCase()))
  return union(
    store.map((o) => o.name),
    copy.optionNameSuggestions,
  ).filter((n) => !own.has(n.toLowerCase()))
}

/** Values offered in the "Add another value" field. */
const MAX_SUGGESTIONS = 50

/** One option opened inline (Shopify layout): its name, each value with a grip and a bin,
 *  "Add another value", Delete and Done to fold it back. */
export default function OptionEditor({
  index,
  option,
  otherNames,
  storeOptions,
  onName,
  onValues,
  onRename,
  handle,
  onRemove,
  onDone,
}: OptionEditorProps) {
  // Hooks
  const { variants: copy } = useCopy(productFormContent)
  const sortLabels = useCopy(reorderLabels)
  const [adding, setAdding] = useState('')
  const listId = useId()

  // Helpers
  const filled = () => option.values.filter((v) => v.trim())

  // Event handlers
  const handleAdd = () => {
    const next = addValue(filled(), adding)
    if (next) onValues(next)
    setAdding('')
  }

  const handleAddKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter' && e.key !== ',') return
    e.preventDefault()
    handleAdd()
  }

  // Render logic
  const values = filled()
  const canFold = option.name.trim() !== '' && values.length > 0
  const suggestions = valueSuggestions(copy, storeOptions, option.name).filter(
    (s) => !values.some((v) => sameValue(v, s)),
  )

  return (
    <div className="flex items-start gap-3 px-4 py-3">
      <span className="-my-1.5 -ml-2 flex">{handle}</span>
      <div className="flex min-w-0 flex-1 flex-col gap-4">
        <Field>
          <FieldLabel htmlFor={`option-name-${index}`}>{copy.optionName}</FieldLabel>
          <SuggestInput
            id={`option-name-${index}`}
            value={option.name}
            suggestions={nameSuggestions(copy, storeOptions, otherNames)}
            onChange={onName}
            placeholder={copy.optionNamePlaceholder}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor={`option-add-${index}`}>{copy.optionValues}</FieldLabel>
          <div className="flex flex-col gap-1.5">
            <SortableStack
              items={values.map((id) => ({ id }))}
              onReorder={(items) => onValues(items.map((i) => i.id))}
              getTitle={(i) => i.id}
              labels={sortLabels}
              className="flex flex-col gap-1.5"
              renderItem={(item, ctx) => (
                <OptionValueRow
                  optionName={option.name}
                  value={item.id}
                  handle={ctx.handle}
                  isTaken={(to) => values.some((v) => v !== item.id && sameValue(v, to))}
                  onRename={(to) => onRename(item.id, to)}
                  onRemove={() => onValues(values.filter((v) => v !== item.id))}
                />
              )}
            />
            {/* Lines up under the value fields: the grip and the bin keep their room. */}
            <div className="flex items-center gap-2 pr-10 pl-10">
              <Input
                id={`option-add-${index}`}
                list={listId}
                value={adding}
                onChange={(e) => setAdding(e.target.value)}
                onKeyDown={handleAddKey}
                onBlur={handleAdd}
                placeholder={copy.addValue}
                autoComplete="off"
                className="flex-1"
              />
              <datalist id={listId}>
                {suggestions.slice(0, MAX_SUGGESTIONS).map((s) => (
                  <option key={s} value={s} />
                ))}
              </datalist>
            </div>
          </div>
        </Field>
        <div className="flex items-center justify-between gap-2">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="bg-destructive/10 text-destructive hover:bg-destructive/20 hover:text-destructive"
            onClick={onRemove}
          >
            {copy.remove}
          </Button>
          <Button type="button" variant="secondary" size="sm" onClick={onDone} disabled={!canFold}>
            {copy.done}
          </Button>
        </div>
      </div>
    </div>
  )
}
