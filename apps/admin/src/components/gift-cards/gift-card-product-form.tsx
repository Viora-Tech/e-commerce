'use client'

import { parseRupees } from '@commerce/money'
import { Trash2 } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { Field, FieldLabel } from '@commerce/ui/shadcn/field'
import { Input } from '@commerce/ui/shadcn/input'
import { useState } from 'react'
import { toast } from 'sonner'
import MoneyInput from '@/components/fields/money-input'
import DataCard from '@/components/layout/data-card'
import PageColumns from '@/components/layout/page-columns'
import PageHeader from '@/components/layout/page-header'
import ProoflyPageBody from '@/components/layout/proofly-page-body'
import SaveBar from '@/components/layout/save-bar'
import { GIFT_CARD_PRODUCT_DEFAULTS, giftCardProductContent } from '@/data/gift-cards'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import { useRouter } from '@/lib/navigation'
import { routes } from '@/lib/routes'

type Row = { key: number; value: string }

/** The API takes at most this many denominations (one variant each). */
const MAX_ROWS = 20

const START: Row[] = GIFT_CARD_PRODUCT_DEFAULTS.map((r, i) => ({ key: i, value: String(r) }))

/** Rupees typed in a row to whole paise; null when it is not a positive amount. */
function positivePaise(text: string): number | null {
  const paise = parseRupees(text)
  return paise && paise > 0 ? paise : null
}

/**
 * Shopify's "Create gift card product": the title in the first card, then currency and the
 * denomination list (one row each, with a bin, and "Add denomination"). Our API makes the
 * product as a draft from these two things; the product page that opens next holds the
 * description, media, status, collections and template.
 */
export default function GiftCardProductForm() {
  // Hooks
  const copy = useCopy(giftCardProductContent)
  const router = useRouter()
  const [title, setTitle] = useState<string>(copy.defaultName)
  const [rows, setRows] = useState<Row[]>(START)
  const [busy, setBusy] = useState(false)

  // Event handlers
  const handleRow = (key: number, value: string) =>
    setRows((prev) => prev.map((r) => (r.key === key ? { ...r, value } : r)))

  const handleRemove = (key: number) => setRows((prev) => prev.filter((r) => r.key !== key))

  const handleAdd = () =>
    setRows((prev) => [...prev, { key: Math.max(-1, ...prev.map((r) => r.key)) + 1, value: '' }])

  const handleSave = async () => {
    if (!canSave) return
    setBusy(true)
    try {
      const { id } = await api.giftCards.createProduct({
        title: title.trim(),
        denominationsPaise: values,
      })
      toast.success(copy.created)
      router.push(routes.products.detail(id))
    } catch (err) {
      toast.error(errorText(err, copy.failed))
      setBusy(false)
    }
  }

  // Render logic
  const parsed = rows.map((r) => positivePaise(r.value))
  const values = [...new Set(parsed.filter((p): p is number => p !== null))]
  const canSave = !busy && title.trim().length > 0 && values.length > 0

  return (
    <ProoflyPageBody>
      <SaveBar
        open
        message={copy.unsaved}
        saveLabel={copy.save}
        discardLabel={copy.discard}
        saving={busy}
        onSave={handleSave}
        onDiscard={() => router.push(routes.products.giftCards())}
      />
      <PageHeader
        title={copy.heading}
        back={{ label: copy.breadcrumb, href: routes.products.giftCards() }}
      />
      <PageColumns
        main={
          <div className="flex flex-col gap-4">
            <DataCard>
              <Field>
                <FieldLabel htmlFor="gcp-title">{copy.title}</FieldLabel>
                <Input
                  id="gcp-title"
                  value={title}
                  maxLength={200}
                  onChange={(e) => setTitle(e.target.value)}
                />
              </Field>
            </DataCard>
            <DataCard>
              <div className="flex flex-col gap-4">
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <Field>
                    <FieldLabel htmlFor="gcp-currency">{copy.currency}</FieldLabel>
                    <Input id="gcp-currency" value={copy.currencyValue} readOnly disabled />
                  </Field>
                  <Field>
                    <FieldLabel htmlFor="gcp-redemption">{copy.redemption}</FieldLabel>
                    <Input id="gcp-redemption" value={copy.redemptionValue} readOnly disabled />
                  </Field>
                </div>
                <p className="rounded-lg bg-muted p-3 text-body text-muted-foreground">
                  {copy.currencyNote}
                </p>
                <Field>
                  <FieldLabel>{copy.denominations}</FieldLabel>
                  <ul className="flex flex-col gap-2">
                    {rows.map((r, i) => (
                      <li key={r.key} className="flex items-center gap-2">
                        <MoneyInput
                          aria-label={copy.denomination(i + 1)}
                          value={r.value}
                          invalid={r.value !== '' && parsed[i] === null}
                          onChange={(v) => handleRow(r.key, v)}
                        />
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label={copy.remove(r.value || String(i + 1))}
                          disabled={rows.length === 1}
                          onClick={() => handleRemove(r.key)}
                        >
                          <Trash2 aria-hidden="true" />
                        </Button>
                      </li>
                    ))}
                  </ul>
                </Field>
                <Button
                  variant="outline"
                  size="sm"
                  className="w-fit"
                  disabled={rows.length >= MAX_ROWS}
                  onClick={handleAdd}
                >
                  {copy.add}
                </Button>
              </div>
            </DataCard>
            <p className="text-caption text-muted-foreground">{copy.afterSave}</p>
          </div>
        }
      />
    </ProoflyPageBody>
  )
}
