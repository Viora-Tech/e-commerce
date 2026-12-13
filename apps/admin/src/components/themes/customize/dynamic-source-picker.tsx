'use client'

import {
  optionsFor,
  type SettingKind,
  type SourceOption,
  type SourceValues,
} from '@commerce/core/dynamic-sources'
import type { TemplateKey } from '@commerce/core/theme'
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@commerce/ui/shadcn/command'
import { Popover, PopoverContent } from '@commerce/ui/shadcn/popover'
import { Spinner } from '@commerce/ui/shadcn/spinner'
import { useEffect, useState } from 'react'
import { dynamicSourcePickerContent } from '@/data/dynamic-sources'
import { useCopy } from '@/hooks/use-copy'
import { hasHiddenEntries, pickerGroups } from '@/lib/dynamic-source-groups'
import {
  loadCatalog,
  loadValues,
  optionParts,
  sourcePreview,
  useDynamicSourceScope,
} from '@/lib/dynamic-sources'
import DynamicSourceMatch from './dynamic-source-match'

type DynamicSourcePickerProps = {
  kind: SettingKind
  template: TemplateKey
  /** The source the setting reads now, ticked in the list. */
  current: string | null
  /** The button the popover opens beside (the field's connect button or its chip). */
  anchor: Element | null
  onPick: (path: string) => void
  onClose: () => void
}

/** How many rows get a preview of their real value (one request per batch). */
const PREVIEW_ROWS = 60

/** A row's own name: "Title", "Care instructions", "Answer". */
const labelOf = (option: SourceOption) => optionParts(option).at(-1) || option.path

/**
 * "Connect dynamic source", Shopify's way: a compact popover beside the field, not a modal. The
 * page's own resource first (a product template's product, then its metafields), then the
 * store; content type entries show when searched for. Only sources whose type fits the setting
 * are listed, each with a preview of its real value; ↑ ↓ and Enter pick (cmdk).
 */
export default function DynamicSourcePicker({
  kind,
  template,
  current,
  anchor,
  onPick,
  onClose,
}: DynamicSourcePickerProps) {
  // Hooks
  const copy = useCopy(dynamicSourcePickerContent)
  const scope = useDynamicSourceScope()
  const [catalog, setCatalog] = useState<SourceOption[] | 'loading' | 'failed'>('loading')
  const [query, setQuery] = useState('')
  const [values, setValues] = useState<SourceValues>({})

  useEffect(() => {
    let alive = true
    loadCatalog(template).then(
      (next) => alive && setCatalog(next),
      () => alive && setCatalog('failed'),
    )
    return () => {
      alive = false
    }
  }, [template])

  // The real values of the rows on show (the previewed product or collection, the store).
  useEffect(() => {
    if (!Array.isArray(catalog)) return
    const shown = pickerGroups(optionsFor(catalog, kind), labelOf, copy.sections, query, current)
      .flatMap((g) => g.rows.map((r) => r.path))
      .slice(0, PREVIEW_ROWS)
    let alive = true
    void loadValues(shown, scope).then((next) => alive && setValues(next))
    return () => {
      alive = false
    }
  }, [catalog, kind, query, current, scope, copy.sections])

  // Render logic
  const options = Array.isArray(catalog) ? optionsFor(catalog, kind) : []
  const groups = pickerGroups(options, labelOf, copy.sections, query, current)
  const hidden = hasHiddenEntries(options, query)

  return (
    <Popover open onOpenChange={(open) => !open && onClose()}>
      <PopoverContent
        anchor={anchor}
        side="left"
        align="start"
        sideOffset={12}
        collisionPadding={12}
        className="w-80 gap-0 p-0"
      >
        <div className="flex flex-col gap-0.5 px-3 pt-3">
          <p className="text-body-strong text-foreground">{copy.title}</p>
          <p className="text-caption text-muted-foreground">{copy.intro[kind]}</p>
        </div>
        <Command shouldFilter={false} className="p-1.5">
          <CommandInput
            value={query}
            onValueChange={setQuery}
            placeholder={copy.search}
            aria-label={copy.search}
            autoFocus
          />
          <CommandList className="max-h-[min(60svh,24rem)]">
            {catalog === 'loading' ? (
              <p className="flex h-24 items-center justify-center gap-2 text-caption text-muted-foreground">
                <Spinner />
                {copy.loading}
              </p>
            ) : catalog === 'failed' ? (
              <p className="flex h-24 items-center justify-center text-caption text-destructive">
                {copy.failed}
              </p>
            ) : options.length === 0 ? (
              <div className="flex flex-col gap-1 px-3 py-6 text-center">
                <p className="text-body-strong text-foreground">{copy.empty}</p>
                <p className="text-caption text-muted-foreground">{copy.emptyHelp}</p>
              </div>
            ) : (
              <>
                <CommandEmpty>
                  <span className="block text-caption text-muted-foreground">
                    {copy.noMatch(query.trim())}
                  </span>
                </CommandEmpty>
                {groups.map((group) => (
                  <CommandGroup key={group.key} heading={group.title}>
                    {group.rows.map((row) => {
                      const preview = sourcePreview(values[row.path])
                      return (
                        <CommandItem
                          key={row.path}
                          value={row.path}
                          data-checked={row.path === current}
                          onSelect={() => onPick(row.path)}
                          className="gap-2"
                        >
                          <span className="min-w-0 shrink-0 truncate text-foreground">
                            <DynamicSourceMatch text={row.label} query={query} />
                          </span>
                          {preview && 'text' in preview ? (
                            <span className="ml-auto min-w-0 truncate text-caption text-muted-foreground">
                              {preview.text}
                            </span>
                          ) : null}
                          {preview && 'image' in preview ? (
                            // biome-ignore lint/performance/noImgElement: a tiny preview of a store file, any host
                            <img
                              src={preview.image}
                              alt=""
                              className="ml-auto size-6 shrink-0 rounded-sm object-cover"
                            />
                          ) : null}
                        </CommandItem>
                      )
                    })}
                  </CommandGroup>
                ))}
              </>
            )}
          </CommandList>
          {hidden ? (
            <p className="border-t border-border/70 px-2.5 pt-2 pb-1 text-caption text-muted-foreground">
              {copy.entriesHint}
            </p>
          ) : null}
        </Command>
      </PopoverContent>
    </Popover>
  )
}
