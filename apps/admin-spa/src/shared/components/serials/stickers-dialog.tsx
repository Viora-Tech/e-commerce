'use client'

import {
  cleanPrefix,
  makeNumber,
  prefixProblem,
  SERIAL_NUMBERS_MAX,
  SERIAL_PREFIX_MAX,
} from '@commerce/core/serials'
import {
  STICKER_PAPERS,
  STICKER_SIZES,
  stickerBars,
  stickerGrid,
  stickerPrefixMax,
} from '@commerce/invoices/stickers'
import { InfoIcon, Printer } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@commerce/ui/shadcn/field'
import { Input } from '@commerce/ui/shadcn/input'
import { useState } from 'react'
import FormDialog from '@/components/layout/form-dialog'
import { serialStickersContent } from '@/data/serial-stickers'
import { useCopy } from '@/hooks/use-copy'
import { unitName } from './serial-columns'
import StickerPreview from './sticker-preview'
import StickerSelect from './sticker-select'
import { useStickers } from './use-stickers'

type StickersDialogProps = {
  product: { variantId: string; title: string; variantTitle: string | null }
  /** Units that have no number yet. */
  max: number
  /** Set while receiving: the numbers belong to this purchase order line. */
  lineId?: string | undefined
  /** Numbers made before: the dialog opens ready to print them again. */
  made?: string[] | undefined
  onMade: (serials: string[]) => void
  onClose: () => void
  /** The boxes do have serials: scan them instead. */
  onScan?: (() => void) | undefined
}

/** As many as one press makes. */
const mostOf = (max: number) => Math.min(max, SERIAL_NUMBERS_MAX)

/** The typed amount; 0 when it is not a number from 1 to `most`. */
const amountOf = (typed: string, most: number): number => {
  const n = /^\d+$/.test(typed.trim()) ? Number(typed) : 0
  return n <= most ? n : 0
}

/**
 * Our own numbers for units with the same barcode on every box: pick the prefix, how many and how
 * the shop prints, then "Make and print". It stays open after, so a paper jam is one more click.
 */
export default function StickersDialog({
  product,
  max,
  lineId,
  made: before,
  onMade,
  onClose,
  onScan,
}: StickersDialogProps) {
  // Hooks
  const copy = useCopy(serialStickersContent)
  const [howMany, setHowMany] = useState(String(before?.length ?? mostOf(max)))
  const stickers = useStickers({
    variantId: product.variantId,
    lineId,
    made: before,
    count: before ? 1 : amountOf(howMany, mostOf(max)),
    onMade,
  })

  // Render logic
  const most = mostOf(max)
  const asked = amountOf(howMany, most)
  const { made, prefix, size, paper, numbers } = stickers
  const count = made?.length ?? asked
  const problem = made || !stickers.ready ? null : prefixProblem(prefix)
  // What is typed now, and the last number the server gave: past 99,999 it is a digit longer.
  const typedNumber = made ? null : makeNumber(cleanPrefix(prefix), 1)
  const wide =
    problem === null &&
    numbers !== null &&
    [typedNumber, numbers.last].some((n) => n !== null && !stickerBars(n, size))
  const prefixError = problem
    ? copy.prefixProblem[problem]
    : wide
      ? copy.tooWide(Math.min(stickerPrefixMax(size), SERIAL_PREFIX_MAX))
      : null
  const countError = !made && asked === 0 ? copy.countProblem(most) : null

  return (
    <FormDialog
      open
      size="wide"
      onOpenChange={(open) => !open && onClose()}
      title={copy.title}
      description={copy.body(unitName(product))}
      submitLabel={made ? copy.again : copy.submit(count)}
      submitIcon={<Printer aria-hidden="true" />}
      {...(made ? { cancelLabel: copy.close } : {})}
      submitDisabled={numbers === null || prefixError !== null || countError !== null}
      onSubmit={stickers.print}
      secondaryAction={
        onScan && !made ? (
          <Button type="button" variant="ghost" onClick={onScan}>
            {copy.scan}
          </Button>
        ) : null
      }
    >
      <div className="flex flex-col gap-6 py-1.5 sm:flex-row sm:items-start">
        <FieldGroup className="min-w-0 flex-1 gap-4">
          <div className="grid grid-cols-2 items-start gap-3">
            <Field data-invalid={prefixError ? true : undefined}>
              <FieldLabel htmlFor="sticker-prefix">{copy.prefix}</FieldLabel>
              <Input
                id="sticker-prefix"
                value={made ? (made[0] ?? '').slice(0, -5) : prefix}
                onChange={(e) => stickers.setPrefix(e.target.value.toUpperCase())}
                disabled={made !== null || !stickers.ready}
                autoComplete="off"
                autoCorrect="off"
                spellCheck={false}
                aria-invalid={prefixError ? true : undefined}
                aria-describedby="sticker-prefix-note"
              />
              <FieldDescription id="sticker-prefix-note" aria-live="polite">
                {prefixError ? <span className="text-danger">{prefixError}</span> : copy.prefixHelp}
              </FieldDescription>
            </Field>
            <Field data-invalid={countError ? true : undefined}>
              <FieldLabel htmlFor="sticker-count">{copy.count}</FieldLabel>
              <Input
                id="sticker-count"
                value={made ? String(made.length) : howMany}
                onChange={(e) => setHowMany(e.target.value)}
                disabled={made !== null}
                inputMode="numeric"
                autoComplete="off"
                className="tabular-nums"
                aria-invalid={countError ? true : undefined}
                aria-describedby="sticker-count-note"
              />
              <FieldDescription id="sticker-count-note" aria-live="polite" className="tabular-nums">
                {countError ? (
                  <span className="text-danger">{countError}</span>
                ) : made ? null : (
                  copy.countHelp(max)
                )}
              </FieldDescription>
            </Field>
          </div>
          <StickerSelect
            id="sticker-size"
            label={copy.size}
            value={size}
            options={STICKER_SIZES.map((s) => ({ value: s, label: copy.sizes[s] }))}
            onChange={stickers.setSize}
          />
          <StickerSelect
            id="sticker-paper"
            label={copy.paper}
            value={paper}
            options={STICKER_PAPERS.map((p) => ({
              value: p,
              label: copy.papers[p](stickerGrid(size, p).perPage),
            }))}
            onChange={stickers.setPaper}
          />
          <div className="flex items-start gap-2 rounded-lg border border-border px-3 py-2.5">
            <InfoIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
            <p className="text-caption text-muted-foreground" aria-live="polite">
              {made ? copy.madeNote(made.length) : copy.note}
            </p>
          </div>
        </FieldGroup>
        <StickerPreview
          product={product}
          numbers={numbers}
          count={count}
          size={size}
          paper={paper}
        />
      </div>
    </FormDialog>
  )
}
