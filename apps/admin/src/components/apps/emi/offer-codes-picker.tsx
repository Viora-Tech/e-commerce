'use client'

import { X } from '@commerce/ui/icons'
import { Badge } from '@commerce/ui/shadcn/badge'
import { Button } from '@commerce/ui/shadcn/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@commerce/ui/shadcn/select'
import Link from '@/components/layout/link'
import { emiContent } from '@/data/emi'
import { useCopy } from '@/hooks/use-copy'
import { routes } from '@/lib/routes'

/** One discount code as `api.emi.offerCodes` lists it. */
export type OfferCode = { id: string; code: string; title: string; value: string; live: boolean }

type OfferCodesPickerProps = {
  codes: OfferCode[] | null
  failed: boolean
  /** The picked codes' ids, in the order the Offers tab lists them. */
  picked: string[]
  onChange: (ids: string[]) => void
}

/** The most codes the app keeps (`MAX_OFFER_CODES`). */
const MAX_PICKED = 20

/**
 * The discount codes to show in the Offers tab: the picked ones (code, value, "Not active now"
 * when it would not show today, Remove), then a Select to add another. A code reaches shoppers
 * only once it is picked here and saved; every other code stays private.
 */
export default function OfferCodesPicker({
  codes,
  failed,
  picked,
  onChange,
}: OfferCodesPickerProps) {
  // Hooks
  const copy = useCopy(emiContent)

  // Event handlers
  const handleAdd = (id: string | null) => {
    if (id && !picked.includes(id)) onChange([...picked, id])
  }
  const handleRemove = (id: string) => onChange(picked.filter((p) => p !== id))

  // Render logic
  const o = copy.offers
  const byId = new Map((codes ?? []).map((c) => [c.id, c]))
  const rows = picked.map((id) => byId.get(id)).filter((c): c is OfferCode => c !== undefined)
  const left = (codes ?? []).filter((c) => !picked.includes(c.id))
  const items = Object.fromEntries(left.map((c) => [c.id, `${c.code} · ${c.value}`]))

  return (
    <div className="mt-3 flex flex-col gap-3">
      <div className="flex flex-col gap-0.5">
        <span className="text-body font-semibold text-ink-strong">{o.codesTitle}</span>
        <span className="text-caption text-muted-foreground">{o.codesHelp}</span>
      </div>
      {failed ? <p className="text-caption text-destructive">{o.codesFailed}</p> : null}
      {rows.map((c) => (
        <div
          key={c.id}
          className="flex items-center gap-2 rounded-lg border border-hairline px-3 py-2"
        >
          <span className="font-mono text-body font-semibold text-ink-strong">{c.code}</span>
          <span className="min-w-0 flex-1 truncate text-caption text-muted-foreground">
            {c.value} · {c.title}
          </span>
          {c.live ? null : <Badge variant="warning">{o.notLive}</Badge>}
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={o.removeCode(c.code)}
            onClick={() => handleRemove(c.id)}
          >
            <X className="size-4" />
          </Button>
        </div>
      ))}
      {codes && codes.length === 0 ? (
        <Link href={routes.discounts.list()} className="text-caption text-primary underline">
          {o.noCodes}
        </Link>
      ) : null}
      {left.length > 0 && picked.length < MAX_PICKED ? (
        <Select items={items} value={null} onValueChange={handleAdd}>
          <SelectTrigger className="w-full sm:w-72" aria-label={o.addCode}>
            <SelectValue placeholder={o.addCode} />
          </SelectTrigger>
          <SelectContent>
            {left.map((c) => (
              <SelectItem key={c.id} value={c.id}>
                <span className="font-mono">{c.code}</span> · {c.value}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      ) : null}
    </div>
  )
}
