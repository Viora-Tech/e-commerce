'use client'

import { Field, FieldLabel } from '@commerce/ui/shadcn/field'
import { useEffect, useState } from 'react'
import RecordCombobox from '@/components/pickers/record-combobox'
import { serialAddContent } from '@/data/serials'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import TrackedProductRow, { type TrackedVariant } from './tracked-product-row'

type TrackedProductPickerProps = { onPick: (product: TrackedVariant) => void }

/** Wait for a pause in typing before searching. */
const PAUSE_MS = 250

/** Search over the products that track serials; those with the most missing come first. */
export default function TrackedProductPicker({ onPick }: TrackedProductPickerProps) {
  // Hooks
  const copy = useCopy(serialAddContent)
  const [search, setSearch] = useState('')
  const [rows, setRows] = useState<TrackedVariant[] | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let cancelled = false
    const timer = setTimeout(
      () => {
        setFailed(false)
        api.serials
          .listProducts({ search: search.trim() || undefined })
          .then((found) => !cancelled && setRows(found))
          .catch(() => !cancelled && setFailed(true))
      },
      search ? PAUSE_MS : 0,
    )
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [search])

  // Render logic
  const status = failed
    ? copy.productsFailed
    : rows === null
      ? copy.searching
      : rows.length === 0
        ? copy.noProducts
        : undefined

  return (
    <Field>
      <FieldLabel htmlFor="serials-product">{copy.product}</FieldLabel>
      <RecordCombobox
        id="serials-product"
        list="panel"
        placeholder={copy.productSearch}
        query={search}
        onQueryChange={setSearch}
        items={rows ?? []}
        itemKey={(r) => r.variantId}
        onPick={onPick}
        renderItem={(r) => <TrackedProductRow product={r} />}
        status={status}
        autoFocus
        listClassName="max-h-64"
      />
    </Field>
  )
}
