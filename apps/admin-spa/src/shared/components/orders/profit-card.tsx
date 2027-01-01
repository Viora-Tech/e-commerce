'use client'

import type { OrderProfit } from '@commerce/core/profit'
import { formatPercent, parseRupees } from '@commerce/money'
import { Save } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { Field, FieldLabel } from '@commerce/ui/shadcn/field'
import { Input } from '@commerce/ui/shadcn/input'
import { useState } from 'react'
import { toast } from 'sonner'
import DataCard from '@/components/layout/data-card'
import DataCardSkeleton from '@/components/layout/data-card-skeleton'
import Link from '@/components/layout/link'
import MoreDetails from '@/components/layout/more-details'
import TotalsList, { type TotalsLine } from '@/components/layout/totals-list'
import { profitCardContent } from '@/data/order-cards'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { useLoad } from '@/hooks/use-load'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import { routes } from '@/lib/routes'

type ProfitCardProps = {
  orderId: string
  /** The order's latest consignment, when there is one: its courier charge can be typed here. */
  shipment: { id: string; courierChargePaise: number | null } | null
}

type NoteKey = keyof OrderProfit['flags']

const NOTE_ORDER: NoteKey[] = [
  'costMissing',
  'costEstimated',
  'packingMissing',
  'packingEstimated',
  'courierMissing',
  'courierEstimated',
  'courierDefaultAbroad',
  'feeMissing',
  'feeFromRate',
  'conversionEstimated',
  'gstEstimated',
]

/**
 * What the order earned after goods, packing, delivery, shipping insurance, payment fees and RTO, with why it may be
 * off. While packing, delivery or a fee is an estimate the profit is a floor ("at least"). One
 * line (profit · margin · Estimated); the breakdown, notes and the courier charge box open with
 * View more details (Figma "Order page · Right column review", change 2).
 */
export default function ProfitCard({ orderId, shipment }: ProfitCardProps) {
  // Hooks
  const copy = useCopy(profitCardContent)
  const fmt = useFormat()
  const [charge, setCharge] = useState(
    shipment?.courierChargePaise != null ? String(shipment.courierChargePaise / 100) : '',
  )
  const [saving, setSaving] = useState(false)
  const [reloadKey, setReloadKey] = useState(0)
  // reloadKey re-runs the read after a courier charge is saved. Staff without analytics access
  // (or a failed read) see no profit card.
  const { data: profit, failed: hidden } = useLoad<OrderProfit | null>(
    () => api.orders.profit({ orderId }),
    [orderId, reloadKey],
  )

  // Event handlers
  const handleSaveCharge = async () => {
    if (!shipment) return
    const paise = charge.trim() === '' ? null : parseRupees(charge)
    if (charge.trim() !== '' && paise === null) {
      toast.error(copy.courierInvalid)
      return
    }
    setSaving(true)
    try {
      await api.orders.setCourierCharge({ shipmentId: shipment.id, chargePaise: paise })
      toast.success(copy.courierSaved)
      setReloadKey((k) => k + 1)
    } catch (err) {
      toast.error(errorText(err, copy.failed))
    } finally {
      setSaving(false)
    }
  }

  // Early returns
  if (hidden && !profit) return null
  // A card of the loaded one's size while the figures load, so the side column does not jump.
  if (!profit) return <DataCardSkeleton fields={0} lines={2} />

  // Render logic
  // [label, paise, a cost taken off (shown with a minus), shown at all]
  const rows: [string, number, boolean, boolean][] = [
    [copy.netSales, profit.netSalesPaise, false, true],
    [copy.goods, profit.goodsPaise, true, true],
    [copy.packing, profit.packingPaise, true, true],
    [copy.courier, profit.courierPaise, true, true],
    [copy.messages, profit.messagesPaise, true, profit.messagesPaise > 0],
    [copy.insurance, profit.insurancePaise, true, profit.insurancePaise > 0],
    [copy.fees, profit.feesPaise, true, true],
    [copy.conversion, profit.conversionPaise, true, profit.conversionPaise !== 0],
    [copy.rto, profit.rtoPaise, true, profit.rtoPaise > 0],
    [copy.supplierCredit, profit.supplierCreditPaise, false, profit.supplierCreditPaise > 0],
  ]
  // Whether the payment fees are the gateway's own figure or estimated from the store's rates.
  const feeSource = profit.feeSource
  const notes = NOTE_ORDER.filter((k) => profit.flags[k])
  const loss = profit.profitPaise < 0
  const profitText = loss ? `−${fmt.money(-profit.profitPaise)}` : fmt.money(profit.profitPaise)
  const lines: TotalsLine[] = [
    ...rows
      .filter(([, , , show]) => show)
      .map(([label, paise, cost]) => ({
        label,
        // A cost below zero is a gain (a better exchange rate than our prices): shown with a plus.
        value:
          cost && paise > 0
            ? `−${fmt.money(paise)}`
            : cost && paise < 0
              ? `+${fmt.money(-paise)}`
              : fmt.money(paise),
        detail:
          label === copy.fees && feeSource ? (
            <span title={copy.feeSourceHelp[feeSource]}>· {copy.feeSource[feeSource]}</span>
          ) : (label === copy.courier && profit.flags.courierEstimated) ||
            (label === copy.packing && profit.flags.packingEstimated) ? (
            <span>· {copy.estimatedDetail}</span>
          ) : undefined,
      })),
    {
      label: copy.profit,
      value: profit.estimated ? copy.atLeast(profitText) : profitText,
      strong: true,
      negative: loss,
    },
  ]

  const marginText =
    profit.marginBps !== null
      ? copy.margin(
          formatPercent(profit.marginBps / 10_000, {
            locale: fmt.intl,
            maximumFractionDigits: 1,
          }),
        )
      : null

  return (
    <DataCard title={copy.title}>
      <div className="flex flex-col gap-3 text-body">
        <p>
          <span className={loss ? 'font-medium text-danger' : 'font-medium text-ink-strong'}>
            {profit.estimated ? copy.atLeast(profitText) : profitText}
          </span>
          {[marginText, profit.estimated ? copy.estimatedTag : null].filter(Boolean).map((part) => (
            <span key={part} className="text-muted-foreground">
              {` · ${part}`}
            </span>
          ))}
        </p>
        <MoreDetails>
          <TotalsList lines={lines} />
          {profit.carriedOverPaise > 0 ? (
            <p className="text-caption text-muted-foreground">
              {copy.carriedOver(fmt.money(profit.carriedOverPaise))}
            </p>
          ) : null}
          {notes.length > 0 ? (
            <ul className="flex flex-col gap-1 text-caption text-muted-foreground">
              {notes.map((k) => (
                <li key={k}>{copy.notes[k]}</li>
              ))}
            </ul>
          ) : null}
          {profit.estimated ? (
            <p className="text-caption text-muted-foreground">{copy.floor}</p>
          ) : null}
          {profit.flags.feeMissing || profit.flags.feeFromRate ? (
            <Link
              href={routes.settings.costs()}
              className="inline-block w-fit text-caption text-primary hover:underline"
            >
              {copy.setRates}
            </Link>
          ) : null}
          {shipment ? (
            <div className="flex items-end gap-2">
              <Field className="flex-1">
                <FieldLabel htmlFor="profit-courier-charge">{copy.courierLabel}</FieldLabel>
                <Input
                  id="profit-courier-charge"
                  inputMode="decimal"
                  value={charge}
                  onChange={(e) => setCharge(e.target.value)}
                  disabled={saving}
                />
              </Field>
              <Button
                variant="outline"
                onClick={handleSaveCharge}
                loading={saving}
                disabled={saving}
              >
                <Save aria-hidden="true" />
                {copy.courierSave}
              </Button>
            </div>
          ) : null}
        </MoreDetails>
      </div>
    </DataCard>
  )
}
