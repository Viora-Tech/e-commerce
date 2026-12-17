import { formatPaise } from '@commerce/blocks'
import type { ShopperRequest } from '@commerce/core'
import { returnReasonLabel } from '@commerce/core/return-reasons'
import { formatAccountDate } from '@/data/account'
import { aftercareContent } from '@/data/aftercare'
import { returnReasonLabels } from '@/data/returns'
import { ACCOUNT_CARD, ACCOUNT_CARD_TITLE } from '@/lib/account-classes'
import ItemPicture from './item-picture'

type RequestItemCardProps = {
  request: ShopperRequest
  imageUrl: string | null
  timeZone: string
}

const copy = aftercareContent.status
const get = aftercareContent.get

function outcome(r: ShopperRequest): string | null {
  if (!r.resolution || r.resolution === 'none' || r.resolution === 'reship') return null
  return r.resolution === 'repair' && r.feePaise > 0 ? get.paidRepair : get[r.resolution]
}

/** "Your swap" (what goes back, what comes) or "Your claim" (the item, its fault, the result). */
export default function RequestItemCard({ request: r, imageUrl, timeZone }: RequestItemCardProps) {
  // Render logic
  const swap = r.kind === 'exchange'
  const { item } = r
  const rows = swap
    ? [{ label: copy.sendingBack, variant: item?.from, price: '' }]
    : [{ label: '', variant: item?.from, price: '' }]
  if (swap && item?.wanted) {
    rows.push({ label: copy.getting, variant: item.wanted, price: formatPaise(0) })
  }
  const until = r.warrantyUntil ? formatAccountDate(r.warrantyUntil, timeZone) : null
  const facts = [
    { label: copy.serial, value: r.serialNumber },
    {
      label: copy.problem,
      value: !swap && r.reason ? returnReasonLabel(r.reason, returnReasonLabels) : null,
    },
    { label: copy.youGet, value: swap ? null : outcome(r) },
    { label: copy.warrantyUntil, value: until },
    { label: copy.fee, value: r.feePaise > 0 ? formatPaise(r.feePaise) : null },
  ].filter((f) => f.value)

  return (
    <section className={ACCOUNT_CARD} aria-labelledby="request-item">
      <h2 id="request-item" className={ACCOUNT_CARD_TITLE}>
        {swap ? copy.yourSwap : copy.yourClaim}
      </h2>
      {rows.map((row) => (
        <div key={row.label} className="flex flex-col gap-2">
          {row.label ? <p className="text-[0.8125rem] text-ck-muted">{row.label}</p> : null}
          <div className="flex items-center gap-3">
            <ItemPicture src={imageUrl} />
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="text-[0.9375rem]">{item?.title}</span>
              {row.variant && row.variant !== 'Default' ? (
                <span className="text-[0.8125rem] text-ck-muted">{row.variant}</span>
              ) : null}
            </div>
            {row.price ? <span className="text-[0.9375rem] tabular-nums">{row.price}</span> : null}
          </div>
        </div>
      ))}
      {facts.length > 0 ? (
        <dl className="flex flex-col gap-2.5 text-[0.9375rem]">
          {facts.map((f) => (
            <div key={f.label} className="flex justify-between gap-3">
              <dt className="text-ck-muted">{f.label}</dt>
              <dd className="min-w-0 text-right break-words">{f.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
    </section>
  )
}
