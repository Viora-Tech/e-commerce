import { Button } from '@commerce/ui/shadcn/button'
import type { ReactNode } from 'react'
import DataCard from '@/components/layout/data-card'
import Link from '@/components/layout/link'
import StatusChip from '@/components/layout/status-chip'
import StatusLabel from '@/components/status/status-label'
import { exchangeDetailContent } from '@/data/aftercare'
import { useCopy } from '@/hooks/use-copy'
import { routes } from '@/lib/routes'
import type { AftercareCardProps } from './aftercare-types'

type ParcelRowProps = { label: string; title: string; note?: string; end: ReactNode }

function ParcelRow({ label, title, note, end }: ParcelRowProps) {
  return (
    <li className="flex flex-wrap items-start justify-between gap-3 border-b border-hairline py-4 first:pt-0 last:border-b-0 last:pb-0">
      <div className="flex min-w-0 flex-col gap-0.5">
        <p className="text-caption text-muted-foreground">{label}</p>
        <p className="break-words text-body font-medium text-ink-strong">{title}</p>
        {note ? <p className="text-caption text-muted-foreground">{note}</p> : null}
      </div>
      <div className="flex flex-wrap items-center gap-2">{end}</div>
    </li>
  )
}

/** The two parcels of an exchange (or a claim): the item coming back and the one going out. */
export default function ExchangeParcelsCard({
  detail: r,
  more,
}: Omit<AftercareCardProps, 'onChanged'>) {
  // Hooks
  const { parcels: copy, steps } = useCopy(exchangeDetailContent)

  // Render logic
  const courier =
    r.pickupCouriers.find((c) => c.id === r.pickupProvider)?.label ?? r.pickupProvider ?? ''
  const backTitle =
    r.pickupMethod === 'courier' && r.pickupWaybill
      ? copy.backCourier(courier, r.pickupWaybill)
      : r.pickupMethod === 'customer'
        ? copy.backCustomer
        : r.receivedAt
          ? steps.received
          : copy.backNotBooked
  const next = more.newOrder
  const swaps = more.kind === 'exchange' && r.preferredResolution === 'exchange'

  return (
    <DataCard title={copy.title}>
      <ul className="flex flex-col">
        <ParcelRow
          label={copy.back}
          title={backTitle}
          {...(!r.pickupMethod && !r.receivedAt && r.wantedPickup
            ? { note: copy.wants[r.wantedPickup] }
            : {})}
          end={
            <>
              {r.pickupMethod || r.receivedAt ? (
                <StatusLabel
                  kind="return"
                  variant="soft"
                  value={r.receivedAt ? 'received' : 'in_transit'}
                />
              ) : (
                <StatusChip>{copy.chips.waiting}</StatusChip>
              )}
              {r.pickupLabelUrl ? (
                <Button
                  variant="outline"
                  nativeButton={false}
                  render={<a href={r.pickupLabelUrl} target="_blank" rel="noreferrer noopener" />}
                >
                  {copy.label}
                </Button>
              ) : null}
            </>
          }
        />
        {r.sentBackAt ? (
          <ParcelRow
            label={copy.out}
            title={copy.sentBack(r.sentBackCourier ?? '', r.sentBackWaybill ?? '')}
            end={<StatusChip tone="violet">{copy.chips.sent}</StatusChip>}
          />
        ) : next ? (
          <ParcelRow
            label={copy.out}
            title={copy.order(next.number)}
            note={copy.orderHint}
            end={
              <>
                <StatusChip tone={next.sentAt ? 'success' : 'info'}>
                  {next.sentAt ? copy.chips.sent : copy.chips.made}
                </StatusChip>
                <Button
                  variant="outline"
                  nativeButton={false}
                  render={<Link href={routes.orders.detail(next.id)} />}
                >
                  {copy.openOrder}
                </Button>
              </>
            }
          />
        ) : swaps ? (
          <ParcelRow
            label={copy.out}
            title={copy.outNotBooked}
            note={copy.outHint[r.receivedAt ? 'straight_away' : more.rules.sendWhen]}
            end={<StatusChip>{copy.chips.notSent}</StatusChip>}
          />
        ) : null}
      </ul>
    </DataCard>
  )
}
