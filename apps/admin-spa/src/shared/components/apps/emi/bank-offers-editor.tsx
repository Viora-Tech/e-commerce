'use client'

import type { EmiBankOfferText } from '@commerce/plugin-emi/offer'
import { Plus, Trash2 } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { Input } from '@commerce/ui/shadcn/input'
import { emiContent } from '@/data/emi'
import { useCopy } from '@/hooks/use-copy'

type BankOffersEditorProps = {
  offers: EmiBankOfferText[]
  onChange: (next: EmiBankOfferText[]) => void
}

/** The limits `EmiDealsSettingsSchema` takes. */
const MAX_OFFERS = 8
const TITLE_MAX = 80
const DETAIL_MAX = 120

/**
 * The merchant's bank and card offers under Payment offers: rows of an offer line and an optional
 * detail line, each with Remove, and Add offer (up to eight). Rows left without words are
 * dropped on save.
 */
export default function BankOffersEditor({ offers, onChange }: BankOffersEditorProps) {
  // Hooks
  const copy = useCopy(emiContent)

  // Event handlers
  const handleEdit = (i: number, next: Partial<EmiBankOfferText>) =>
    onChange(offers.map((o, j) => (j === i ? { ...o, ...next } : o)))
  const handleRemove = (i: number) => onChange(offers.filter((_, j) => j !== i))
  const handleAdd = () => onChange([...offers, { title: '', detail: '' }])

  // Render logic
  const o = copy.offers

  return (
    <div className="mt-3 flex flex-col gap-3">
      <div className="flex flex-col gap-0.5">
        <span className="text-body font-semibold text-ink-strong">{o.bankTitle}</span>
        <span className="text-caption text-muted-foreground">{o.bankHelp}</span>
      </div>
      {offers.map((offer, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: rows have no id; order is the identity.
        <div key={i} className="flex items-start gap-2">
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <Input
              aria-label={o.bankOfferTitle}
              placeholder={o.bankOfferTitlePlaceholder}
              maxLength={TITLE_MAX}
              value={offer.title}
              onChange={(e) => handleEdit(i, { title: e.target.value })}
            />
            <Input
              aria-label={o.bankOfferDetail}
              placeholder={o.bankOfferDetailPlaceholder}
              maxLength={DETAIL_MAX}
              value={offer.detail}
              onChange={(e) => handleEdit(i, { detail: e.target.value })}
            />
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={o.removeBankOffer(i + 1)}
            onClick={() => handleRemove(i)}
          >
            <Trash2 className="size-4" />
          </Button>
        </div>
      ))}
      {offers.length < MAX_OFFERS ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="self-start"
          onClick={handleAdd}
        >
          <Plus className="size-4" />
          {o.addBankOffer}
        </Button>
      ) : null}
    </div>
  )
}
