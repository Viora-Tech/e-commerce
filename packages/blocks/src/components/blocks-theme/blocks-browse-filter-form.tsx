'use client'

import { useEffect, useRef } from 'react'
import { blocksBrowseContent as copy } from '../../data/blocks-theme-browse'
import type { BlocksBrowseView } from '../../types'
import Icon from '../icon'
import { FILTERS } from './blocks-browse-styles'
import { swatchColour } from './blocks-card-swatches'
import { isColourOption } from './blocks-pdp-variant-match'

type BlocksBrowseFilterFormProps = {
  view: BlocksBrowseView
  editing: boolean
  /** Keeps ids unique when the form is drawn twice (sidebar and sheet). */
  idPrefix: string
  showCounts: boolean
  swatches: boolean
  /** The groups as a row of menus, one open at a time, instead of a list. */
  menus?: boolean | undefined
}

/** A filter form's fields as a clean address: blank prices and the first page dropped. */
const urlFor = (form: HTMLFormElement) => {
  const params = new URLSearchParams()
  for (const [k, v] of new FormData(form).entries())
    if (typeof v === 'string' && v.trim() !== '') params.append(k, v)
  const qs = params.toString()
  const action = form.getAttribute('action') ?? ''
  return qs ? `${action}?${qs}` : action
}

/**
 * The filter groups as one GET form: checkboxes per value, a price range, Apply. As a list (the
 * sidebar, the sheet) or a row of menus.
 */
export default function BlocksBrowseFilterForm({
  view,
  editing,
  idPrefix,
  showCounts,
  swatches,
  menus = false,
}: BlocksBrowseFilterFormProps) {
  // Hooks
  const ref = useRef<HTMLFormElement>(null)
  // An open menu shuts on a click elsewhere or Escape, as a select does.
  useEffect(() => {
    if (!menus) return
    const shut = (keep: Node | null) => {
      for (const d of ref.current?.querySelectorAll('details[open]') ?? [])
        if (!keep || !d.contains(keep)) d.removeAttribute('open')
    }
    const handlePointer = (e: PointerEvent) => shut(e.target as Node)
    const handleKey = (e: KeyboardEvent) => e.key === 'Escape' && shut(null)
    document.addEventListener('pointerdown', handlePointer)
    document.addEventListener('keydown', handleKey)
    return () => {
      document.removeEventListener('pointerdown', handlePointer)
      document.removeEventListener('keydown', handleKey)
    }
  }, [menus])

  // Event handlers
  /** A menu near the right edge opens towards the left, so it never runs off the page. */
  const handleToggle = (e: React.ToggleEvent<HTMLDetailsElement>) => {
    const menu = e.currentTarget
    menu.removeAttribute('data-end')
    const right = menu.lastElementChild?.getBoundingClientRect().right ?? 0
    if (menu.open && right > document.documentElement.clientWidth) menu.setAttribute('data-end', '')
  }
  const handleChange = (e: React.ChangeEvent<HTMLFormElement>) => {
    if (editing || (e.target instanceof HTMLInputElement && e.target.type === 'number')) return
    window.location.assign(urlFor(e.currentTarget))
  }
  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    if (!editing) window.location.assign(urlFor(e.currentTarget))
  }

  return (
    <form
      ref={ref}
      action={view.path}
      method="get"
      onChange={handleChange}
      onSubmit={handleSubmit}
      className={menus ? FILTERS.menus : undefined}
    >
      {view.q ? <input type="hidden" name="q" value={view.q} /> : null}
      {view.sortParam ? <input type="hidden" name="sort_by" value={view.sortParam} /> : null}
      {view.groups.map((g) => (
        <details
          key={g.id}
          open={menus ? undefined : g.open}
          name={menus ? `${idPrefix}-menus` : undefined}
          className={menus ? FILTERS.menu : FILTERS.group}
          onToggle={menus ? handleToggle : undefined}
        >
          <summary className={menus ? FILTERS.menuButton : FILTERS.summary}>
            {g.title}
            {menus ? <Icon name="chevron-down" size={14} /> : <span aria-hidden="true">+</span>}
          </summary>
          <div className={menus ? FILTERS.menuPanel : FILTERS.values}>
            {g.price ? (
              <div className="flex flex-col gap-2">
                <p className="m-0 text-xs text-(--muted-foreground)">
                  {copy.ui.priceUpTo(`₹${g.price.max.toLocaleString('en-IN')}`)}
                </p>
                <div className={FILTERS.price}>
                  <input
                    id={`${idPrefix}-${g.id}-min`}
                    className={FILTERS.priceInput}
                    type="number"
                    min={0}
                    inputMode="numeric"
                    name={g.price.minParam}
                    placeholder={copy.ui.from}
                    aria-label={copy.ui.from}
                    defaultValue={g.price.min ?? ''}
                  />
                  <span aria-hidden="true">–</span>
                  <input
                    id={`${idPrefix}-${g.id}-max`}
                    className={FILTERS.priceInput}
                    type="number"
                    min={0}
                    inputMode="numeric"
                    name={g.price.maxParam}
                    placeholder={String(g.price.max)}
                    aria-label={copy.ui.to}
                    defaultValue={g.price.to ?? ''}
                  />
                </div>
                {menus ? (
                  <button type="submit" className={FILTERS.apply}>
                    {copy.ui.apply}
                  </button>
                ) : null}
              </div>
            ) : (
              g.values.map((v) => (
                <label key={`${g.id}-${v.value}`} className={FILTERS.check}>
                  <input
                    type="checkbox"
                    name={g.param}
                    value={v.value}
                    defaultChecked={v.checked}
                    className={FILTERS.box}
                  />
                  <FilterSwatch value={swatches && isColourOption(g.title) ? v.label : null} />
                  <span>{v.label}</span>
                  {showCounts ? <span className={FILTERS.countNum}>{v.count}</span> : null}
                </label>
              ))
            )}
          </div>
        </details>
      ))}
      {menus ? null : (
        <button type="submit" className={FILTERS.apply}>
          {copy.ui.apply}
        </button>
      )}
    </form>
  )
}

/** A colour filter value's dot; nothing for a value that names no known colour. */
const FilterSwatch = ({ value }: { value: string | null }) => {
  const colour = value ? swatchColour(value) : null
  return colour ? (
    <span aria-hidden className={FILTERS.swatch} style={{ backgroundColor: colour }} />
  ) : null
}
