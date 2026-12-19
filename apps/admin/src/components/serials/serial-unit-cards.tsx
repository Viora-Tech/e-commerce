'use client'

import { permissions } from '@commerce/core/permissions'
import DataCard from '@/components/layout/data-card'
import KeyValueList, { type KeyValueRow } from '@/components/layout/key-value-list'
import StatusLabel from '@/components/status/status-label'
import { serialsContent, serialUnitContent } from '@/data/serials'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { usePermissions } from '@/hooks/use-permissions'
import { routes } from '@/lib/routes'
import type { SerialUnit } from './serial-unit-page'

type SerialUnitCardsProps = { unit: SerialUnit }

/** "This unit" (product, place, what it replaces) and "Who has it" (the customer and the order). */
export default function SerialUnitCards({ unit }: SerialUnitCardsProps) {
  // Hooks
  const copy = useCopy(serialUnitContent)
  const list = useCopy(serialsContent)
  const fmt = useFormat()
  const { hasPermission, loading } = usePermissions()

  // Helpers
  const unitLink = (u: { id: string; serial: string } | null) =>
    u ? { value: u.serial, href: routes.stock.serialNumber(u.id) } : null

  // Render logic
  const { order, customer, payment, product } = unit
  const seesOrders = loading || hasPermission(permissions.ORDERS_READ)
  const replaces = unitLink(unit.replaces)
  const replacedBy = unitLink(unit.replacedBy)
  const where =
    unit.status === 'in_stock'
      ? copy.holder.inStock(unit.location?.name ?? null)
      : unit.status === 'written_off'
        ? copy.holder.removed
        : unit.status === 'returned'
          ? copy.holder.returned
          : !order
            ? copy.holder.gone
            : !seesOrders
              ? copy.holder.hidden
              : null
  const about: KeyValueRow[] = [
    {
      label: list.columns.product,
      value: product.variantTitle ? `${product.title} · ${product.variantTitle}` : product.title,
      href: routes.products.detail(product.id),
    },
    { label: copy.unit.sku, value: product.sku, copy: true },
    { label: list.columns.serial, value: unit.serial, copy: true },
    { label: copy.unit.location, value: unit.location?.name, hidden: !unit.location },
    { label: copy.unit.replaces, value: null, ...replaces, hidden: !replaces },
    {
      label: copy.unit.replacedBy,
      value: copy.unit.waitingForNew,
      ...replacedBy,
      hidden: unit.status !== 'replaced',
    },
  ]
  const holder: KeyValueRow[] = order
    ? [
        {
          label: copy.holder.customer,
          value: customer?.name,
          ...(customer?.id ? { href: routes.customers.detail(customer.id) } : {}),
          hidden: !customer,
        },
        { label: copy.holder.phone, value: customer?.phone, copy: true, hidden: !customer?.phone },
        {
          label: copy.holder.order,
          value: list.orderNumber(order.number),
          ...(seesOrders ? { href: routes.orders.detail(order.id) } : {}),
        },
        { label: copy.holder.soldOn, value: fmt.date(order.soldAt ?? order.placedAt) },
        {
          label: copy.unit.price,
          value: unit.unitPricePaise === null ? null : fmt.money(unit.unitPricePaise),
          hidden: unit.unitPricePaise === null,
        },
        {
          label: copy.holder.payment,
          value: payment ? <StatusLabel kind="orderPayment" value={payment.status} /> : null,
          hidden: !payment,
        },
      ]
    : []

  return (
    <>
      <DataCard title={copy.unit.title}>
        <KeyValueList rows={about} className="sm:grid sm:grid-cols-2" />
      </DataCard>
      <DataCard title={copy.holder.title} bodyClassName="flex flex-col gap-3">
        {where ? <p className="text-body text-muted-foreground">{where}</p> : null}
        {holder.length > 0 ? (
          <KeyValueList rows={holder} className="sm:grid sm:grid-cols-2" />
        ) : null}
      </DataCard>
    </>
  )
}
