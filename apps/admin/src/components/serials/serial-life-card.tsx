'use client'

import {
  type IconComponent,
  Package,
  PackageCheck,
  PackageX,
  Pencil,
  Plus,
  RotateCcw,
  Trash2,
  Undo,
} from '@commerce/ui/icons'
import type { ReactNode } from 'react'
import DataCard from '@/components/layout/data-card'
import Link from '@/components/layout/link'
import Timeline from '@/components/layout/timeline'
import { serialsContent, serialUnitContent } from '@/data/serials'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { routes } from '@/lib/routes'
import type { SerialUnit } from './serial-unit-page'

type SerialLifeCardProps = { life: SerialUnit['life'] }
type Event = SerialUnit['life'][number]

const ICON: Record<Event['kind'], IconComponent> = {
  received: PackageCheck,
  added: Plus,
  packed: Package,
  unpacked: Undo,
  returned: RotateCcw,
  restocked: PackageCheck,
  replaced: PackageX,
  replacement_undone: Undo,
  corrected: Pencil,
  written_off: Trash2,
}

const LINK = 'underline-offset-4 hover:underline'

/** Everything that happened to the unit, newest first, with a link to what it happened with. */
export default function SerialLifeCard({ life }: SerialLifeCardProps) {
  // Hooks
  const { life: copy } = useCopy(serialUnitContent)
  const list = useCopy(serialsContent)
  const fmt = useFormat()

  // Helpers
  const detail = (e: Event): ReactNode => {
    const parts: { key: string; node: ReactNode }[] = []
    if (e.purchaseOrder) {
      parts.push({
        key: 'po',
        node: (
          <Link href={routes.stock.purchaseOrder(e.purchaseOrder.id)} className={LINK}>
            {list.purchaseOrder(e.purchaseOrder.number)}
          </Link>
        ),
      })
    }
    if (e.order) {
      parts.push({
        key: 'order',
        node: (
          <Link href={routes.orders.detail(e.order.id)} className={LINK}>
            {copy.order(e.order.number)}
          </Link>
        ),
      })
    }
    if (e.return) {
      parts.push({
        key: 'return',
        node: (
          <Link href={routes.orders.returnDetail(e.return.id)} className={LINK}>
            {e.return.label}
          </Link>
        ),
      })
    }
    if (e.note) {
      parts.push({ key: 'note', node: e.kind === 'corrected' ? copy.was(e.note) : e.note })
    }
    if (e.author) parts.push({ key: 'author', node: copy.by(e.author) })
    return (
      <span className="wrap-anywhere">
        {parts.map((p, i) => (
          <span key={p.key}>
            {i > 0 ? ' · ' : null}
            {p.node}
          </span>
        ))}
      </span>
    )
  }

  // Render logic
  return (
    <DataCard title={copy.title}>
      <Timeline
        variant="rail"
        items={life.map((e) => ({
          id: e.id,
          title: e.kind === 'packed' && e.return ? copy.sentAgain : copy[e.kind],
          time: fmt.dateTime(e.at),
          detail: detail(e),
          icon: ICON[e.kind],
          tone: e.kind === 'written_off' || e.kind === 'replaced' ? 'danger' : 'neutral',
        }))}
      />
    </DataCard>
  )
}
