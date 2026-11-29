'use client'

import { ArrowLeftRight, Pencil } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import CustomerAvatar from '@/components/customers/customer-avatar'
import CopyButton from '@/components/fields/copy-button'
import ActionMenu from '@/components/layout/action-menu'
import ContactActions from '@/components/layout/contact-actions'
import DataCard from '@/components/layout/data-card'
import LabeledGroup from '@/components/layout/labeled-group'
import { orderCustomerContent } from '@/data/customer-merge'
import { stateName } from '@/data/india'
import { orderDetailContent } from '@/data/order-detail'
import { useCopy } from '@/hooks/use-copy'
import { phoneForDisplay } from '@/lib/phone-display'
import { routes } from '@/lib/routes'
import ChangeCustomerDialog from './change-customer-dialog'
import EditOrderContactDialog from './edit-order-contact-dialog'
import type { OrderDetail } from './order-detail-types'

type CustomerCardProps = {
  order: OrderDetail
}

/**
 * Who ordered, then where it goes as its own section. The address's copy button puts the
 * fields on the clipboard one per line, as courier apps ask: name, phone, address, city,
 * state, PIN code.
 */
type PostalAddress = {
  line1: string
  line2?: string | null
  city: string
  stateCode: string
  pincode: string
  /** ISO country; an address outside India names it (a courier abroad needs it). */
  country?: string | null
}

/** The country line of an address outside India; nothing for India. */
function countryLine(code: string | null | undefined): string | null {
  if (!code || code === 'IN') return null
  return new Intl.DisplayNames(['en'], { type: 'region' }).of(code) ?? code
}

/** An address as lines, as on a parcel. */
function linesOf(x: PostalAddress): string[] {
  return [
    x.line1,
    x.line2,
    `${x.city}, ${stateName(x.stateCode)} ${x.pincode}`,
    countryLine(x.country),
  ].filter((l): l is string => Boolean(l?.trim()))
}

type ContactLineProps = { value: string; href: string; what: string }

/** Email or phone as a plain line, its copy button showing on hover. */
function ContactLine({ value, href, what }: ContactLineProps) {
  return (
    <div className="group/row flex min-w-0 items-center gap-1">
      <a href={href} className="min-w-0 truncate text-link underline-offset-2 hover:underline">
        {value}
      </a>
      <CopyButton value={value} what={what} />
    </div>
  )
}

type AddressBlockProps = {
  lines: string[]
  what: string
  /** What the copy button copies; the lines by default. */
  value?: string | undefined
}

/** A postal address as lines, with one small copy button for all of it. */
function AddressBlock({ lines, what, value }: AddressBlockProps) {
  return (
    <div className="flex items-start justify-between gap-2">
      <p className="min-w-0 break-words">
        {lines.map((l) => (
          <span key={l} className="block">
            {l}
          </span>
        ))}
      </p>
      <CopyButton value={value ?? lines.join('\n')} what={what} visible />
    </div>
  )
}

export default function CustomerCard({ order }: CustomerCardProps) {
  // Hooks
  const copy = useCopy(orderDetailContent)
  const moveCopy = useCopy(orderCustomerContent)
  const router = useRouter()
  const [editing, setEditing] = useState(false)
  const [changing, setChanging] = useState(false)

  // Render logic
  const c = copy.customer
  const a = order.shippingAddress
  const name = a?.name || order.customer?.name || ''
  const phone = order.phone || a?.phone || ''
  // An address reads as a block, as on a parcel: one row per labelled field made the card very
  // tall (audit #13). One copy button takes the whole address.
  const bill = order.billingAddress
  const billingLines = bill
    ? [bill.name, ...linesOf(bill), bill.phone].filter((l): l is string => Boolean(l?.trim()))
    : []
  // The address's copy button takes it in courier-app order: name, phone, address, city, state,
  // PIN code (the big "Copy all for courier" button is gone, owner 29 Nov 2026).
  const allText = [
    name,
    phone,
    a?.line1,
    a?.line2,
    a?.city,
    a ? stateName(a.stateCode) : '',
    a?.pincode,
    countryLine(a?.country),
  ]
    .filter((v): v is string => Boolean(v))
    .join('\n')
  const profileHref = order.customer ? `/customers/${order.customer.id}` : null

  return (
    <>
      <DataCard
        title={c.heading}
        // An imported order's contact and addresses can be corrected too; its lines and money
        // stay read-only (the Imported banner says so).
        action={
          <div className="flex items-center gap-1">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              title={c.editHint}
              onClick={() => setEditing(true)}
            >
              <Pencil />
              {c.edit}
            </Button>
            <ActionMenu
              label={moveCopy.changeHint}
              items={[
                { label: moveCopy.change, icon: ArrowLeftRight, onSelect: () => setChanging(true) },
              ]}
            />
          </div>
        }
      >
        {/* Shopify layout (owner, 29 Nov 2026): who, then email and phone with Call / WhatsApp
          as icon buttons on the phone line, and the business buyer. The addresses are their
          own section below; the customer's note is the Notes card's. */}
        <div className="flex flex-col gap-4 text-body">
          <div className="flex items-center gap-2.5">
            <CustomerAvatar
              name={name || null}
              email={order.email}
              className="size-8 bg-muted font-medium text-foreground"
            />
            <div className="flex min-w-0 flex-col">
              {profileHref ? (
                <Link
                  href={profileHref}
                  className="truncate font-medium text-ink-strong hover:underline"
                >
                  {name || order.email}
                </Link>
              ) : (
                <span className="truncate font-medium text-ink-strong">{name || order.email}</span>
              )}
              {order.customer ? (
                order.customerOrderNumber > 0 && order.email ? (
                  <Link
                    href={`${routes.orders.list()}?query=${encodeURIComponent(order.email)}`}
                    className="w-fit text-xs text-muted-foreground hover:text-foreground hover:underline"
                  >
                    {c.orderCount(order.customerOrderNumber)}
                  </Link>
                ) : null
              ) : (
                <span className="text-xs text-muted-foreground">{c.guest}</span>
              )}
            </div>
          </div>

          {/* The name is the line above; email and phone are plain lines, copied on hover. */}
          {order.email || phone ? (
            <LabeledGroup label={c.contact}>
              {order.email ? (
                <ContactLine value={order.email} href={`mailto:${order.email}`} what={c.email} />
              ) : null}
              {phone ? (
                <div className="flex items-center justify-between gap-2">
                  <ContactLine
                    value={phoneForDisplay(phone)}
                    href={`tel:${phone}`}
                    what={c.phone}
                  />
                  <ContactActions
                    phone={phone}
                    layout="icons"
                    chat={{
                      target: { kind: 'order', id: order.id },
                      onOpened: () => router.refresh(),
                    }}
                  />
                </div>
              ) : null}
            </LabeledGroup>
          ) : null}

          {order.buyerGstin ? (
            <LabeledGroup label={c.business}>
              {order.buyerBusinessName ? <p>{order.buyerBusinessName}</p> : null}
              <div className="flex items-center gap-1">
                <span className="font-mono">{order.buyerGstin}</span>
                <CopyButton value={order.buyerGstin} what={c.gstin} visible />
              </div>
            </LabeledGroup>
          ) : null}
        </div>

        {editing ? (
          <EditOrderContactDialog
            order={order}
            open
            onClose={() => setEditing(false)}
            onSaved={() => router.refresh()}
          />
        ) : null}
        <ChangeCustomerDialog
          order={order}
          open={changing}
          onClose={() => setChanging(false)}
          onChanged={() => router.refresh()}
        />
      </DataCard>
      <DataCard title={c.address}>
        <div className="flex flex-col gap-4 text-body">
          {a ? (
            <AddressBlock lines={linesOf(a)} what={c.allDetails} value={allText} />
          ) : (
            <p className="text-muted-foreground">{c.noAddress}</p>
          )}
          {bill ? (
            <LabeledGroup label={c.billingAddress}>
              <AddressBlock lines={billingLines} what={c.billingAddress} />
            </LabeledGroup>
          ) : a ? (
            <p className="text-caption text-muted-foreground">{c.billingSame}</p>
          ) : null}
        </div>
      </DataCard>
    </>
  )
}
