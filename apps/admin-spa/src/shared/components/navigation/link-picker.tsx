'use client'

import { cn } from '@commerce/ui/lib/utils'
import { Input } from '@commerce/ui/shadcn/input'
import { type KeyboardEvent, useEffect, useId, useRef, useState } from 'react'
import { menuEditorContent } from '@/data/menu-editor'
import type { MenuItem } from '@/data/menus'
import { useCopy } from '@/hooks/use-copy'
import { useLoad } from '@/hooks/use-load'
import LinkPickerList from './link-picker-list'
import {
  type DrillCategory,
  isDrill,
  LINK_CATEGORIES,
  type LinkOption,
  linkText,
  loadCategory,
  pastedUrl,
  TYPE_ICON,
} from './link-sources'
import { pickerEntries } from './picker-entries'

type LinkPickerProps = {
  id: string
  item: Pick<MenuItem, 'type' | 'value'>
  /** The title of the record picked in this visit, shown in place of its path. */
  pickedTitle?: string | undefined
  invalid?: boolean
  describedBy?: string | undefined
  onPick: (option: LinkOption) => void
  onClear: () => void
}

type Level = 'root' | DrillCategory

/** Below this much room under the field, the list opens above it. */
const ROOM_REM = 20
const DRILLS = LINK_CATEGORIES.filter(isDrill)

/** Types that need a record or address picked before they link anywhere. */
const isDrillType = (type: MenuItem['type']) =>
  type !== 'home' && type !== 'search' && type !== 'collections'

async function searchAll(query: string): Promise<LinkOption[]> {
  const lists = await Promise.all(DRILLS.map((c) => loadCategory(c, query)))
  return lists.flat().slice(0, 50)
}

/**
 * Shopify's Link field: "Search or paste link". Focus opens the store's link types (Home page,
 * Search, then Collections, Products, Pages, Blogs, Blog posts, Policies to drill into, each
 * with Back and a result count); typing searches the open list, or everything from the top; an
 * address (a /path or a domain) becomes a "Link to" row and is kept on Enter or on leaving.
 */
export default function LinkPicker({
  id,
  item,
  pickedTitle,
  invalid,
  describedBy,
  onPick,
  onClear,
}: LinkPickerProps) {
  // Hooks
  const copy = useCopy(menuEditorContent)
  const listId = useId()
  const inputRef = useRef<HTMLInputElement>(null)
  /** Set by a pick, so the blur that follows does not also keep the typed text. */
  const picked = useRef(false)
  const [open, setOpen] = useState(false)
  const [above, setAbove] = useState(false)
  const [level, setLevel] = useState<Level>('root')
  const [query, setQuery] = useState('')
  const [typed, setTyped] = useState(false)
  const [search, setSearch] = useState('')
  const [active, setActive] = useState(0)

  // Products search on the server: wait for a pause in typing.
  useEffect(() => {
    const t = setTimeout(() => setSearch(typed ? query.trim() : ''), 200)
    return () => clearTimeout(t)
  }, [query, typed])

  const results = useLoad<LinkOption[]>(async () => {
    if (!open) return []
    if (level !== 'root') return loadCategory(level, search)
    return search ? searchAll(search) : []
  }, [open, level, search])

  // Helpers
  const close = () => {
    setOpen(false)
    setTyped(false)
    setLevel('root')
    setActive(0)
  }

  const choose = (option: LinkOption) => {
    picked.current = true
    onPick(option)
    close()
    inputRef.current?.blur()
  }

  const drill = (next: Level) => {
    setLevel(next)
    setQuery('')
    setTyped(false)
    setActive(0)
    inputRef.current?.focus()
  }

  // Event handlers
  const handleFocus = () => {
    const rect = inputRef.current?.getBoundingClientRect()
    const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16
    const below = rect ? window.innerHeight - rect.bottom : Number.POSITIVE_INFINITY
    setAbove(Boolean(rect) && below < ROOM_REM * rem && (rect?.top ?? 0) > below)
    picked.current = false
    setQuery(shownText)
    setTyped(false)
    setOpen(true)
  }

  const handleBlur = () => {
    if (typed && !picked.current) {
      const url = pastedUrl(query)
      if (url) onPick({ type: 'url', value: url, title: url })
      else if (!query.trim()) onClear()
    }
    picked.current = false
    close()
  }

  const handleChange = (value: string) => {
    setQuery(value)
    setTyped(true)
    setActive(0)
    if (!open) setOpen(true)
  }

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      if (!open) return handleFocus()
      const step = e.key === 'ArrowDown' ? 1 : -1
      setActive((current + step + entries.length) % Math.max(entries.length, 1))
      return
    }
    if (e.key === 'Enter') {
      e.preventDefault()
      entries[current]?.run()
      return
    }
    if (e.key === 'Escape' && open) {
      e.stopPropagation()
      close()
      return
    }
    if (e.key === 'Backspace' && level !== 'root' && !query) drill('root')
  }

  // Render logic
  const roots = copy.picker.categories
  const shownText =
    item.value || !isDrillType(item.type)
      ? (pickedTitle ?? linkText(item, roots, copy.picker.allCollections))
      : ''
  const hasValue = Boolean(shownText)
  const { entries, optionCount } = pickerEntries({
    level,
    typed,
    query,
    results: results.data ?? [],
    labels: copy.picker,
    choose,
    drill,
  })
  const loading = results.loading && (level !== 'root' || Boolean(search))
  const current = Math.min(active, Math.max(entries.length - 1, 0))
  const Icon = TYPE_ICON[item.type]

  return (
    <div className="relative">
      {hasValue && !typed ? (
        <Icon
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
        />
      ) : null}
      <Input
        ref={inputRef}
        id={id}
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={open && entries.length ? `${listId}-${current}` : undefined}
        aria-invalid={invalid ? true : undefined}
        aria-describedby={describedBy}
        autoComplete="off"
        data-1p-ignore
        data-lpignore="true"
        placeholder={copy.editor.linkPlaceholder}
        value={open ? query : shownText}
        onFocus={handleFocus}
        onBlur={handleBlur}
        onChange={(e) => handleChange(e.target.value)}
        onKeyDown={handleKeyDown}
        className={cn(hasValue && !typed && 'pl-8')}
      />
      {open ? (
        <LinkPickerList
          id={listId}
          entries={entries}
          activeIndex={current}
          onHover={setActive}
          section={level === 'root' && !(typed && query.trim()) ? copy.picker.section : undefined}
          count={level !== 'root' ? copy.picker.results(optionCount) : undefined}
          loading={loading}
          loadingLabel={copy.picker.loading}
          empty={
            !loading && entries.length === 0 && typed && query.trim()
              ? copy.picker.noResults
              : undefined
          }
          above={above}
        />
      ) : null}
    </div>
  )
}
