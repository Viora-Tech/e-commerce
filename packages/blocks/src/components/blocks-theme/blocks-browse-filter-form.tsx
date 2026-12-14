'use client'

import { blocksBrowseContent as copy } from '../../data/blocks-theme-browse'
import type { BlocksBrowseView } from '../../types'
import { FILTERS } from './blocks-browse-styles'

type BlocksBrowseFilterFormProps = {
  view: BlocksBrowseView
  editing: boolean
  /** Keeps ids unique when the form is drawn twice (sidebar and sheet). */
  idPrefix: string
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

/** The filter groups as one GET form: checkboxes per value, a price range, Apply. */
export default function BlocksBrowseFilterForm({
  view,
  editing,
  idPrefix,
}: BlocksBrowseFilterFormProps) {
  // Event handlers
  const handleChange = (e: React.ChangeEvent<HTMLFormElement>) => {
    if (editing || (e.target instanceof HTMLInputElement && e.target.type === 'number')) return
    window.location.assign(urlFor(e.currentTarget))
  }
  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    if (!editing) window.location.assign(urlFor(e.currentTarget))
  }

  return (
    <form action={view.path} method="get" onChange={handleChange} onSubmit={handleSubmit}>
      {view.q ? <input type="hidden" name="q" value={view.q} /> : null}
      {view.sortParam ? <input type="hidden" name="sort_by" value={view.sortParam} /> : null}
      {view.groups.map((g) => (
        <details key={g.id} open={g.open} className={FILTERS.group}>
          <summary className={FILTERS.summary}>
            {g.title}
            <span aria-hidden="true">+</span>
          </summary>
          <div className={FILTERS.values}>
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
                  <span>{v.label}</span>
                  <span className={FILTERS.countNum}>{v.count}</span>
                </label>
              ))
            )}
          </div>
        </details>
      ))}
      <button type="submit" className={FILTERS.apply}>
        {copy.ui.apply}
      </button>
    </form>
  )
}
