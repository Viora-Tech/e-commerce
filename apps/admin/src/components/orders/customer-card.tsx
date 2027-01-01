'use client'

import { ArrowLeftRight, Copy, Pencil, Phone, WhatsappLogo } from '@commerce/ui/icons'
import { useState } from 'react'
import { toast } from 'sonner'
import CopyButton from '@/components/fields/copy-button'
import DataCard from '@/components/layout/data-card'
import LabeledGroup from '@/components/layout/labeled-group'
import Link from '@/components/layout/link'
import WhatsappChatDialog from '@/components/layout/whatsapp-chat-dialog'
import { orderCustomerContent } from '@/data/customer-merge'
import { orderDetailContent } from '@/data/order-detail'
import { useCopy } from '@/hooks/use-copy'
import { telUrl, whatsappUrl } from '@/lib/customer-contact'
import { useRouter } from '@/lib/navigation'
import { phoneForDisplay } from '@/lib/phone-display'
import { routes } from '@/lib/routes'
import ChangeCustomerDialog from './change-customer-dialog'
import EditOrderContactDialog from './edit-order-contact-dialog'
import { courierText, orderPhone, recipientName } from './order-address'
import type { OrderDetail } from './order-detail-types'

type CustomerCardProps = {
  order: OrderDetail
}

type ContactLineProps = { value: string; href: string; what: string }

/** Email or phone as a plain line, its copy button showing on hover. */
function ContactLine({ value, href, what }: ContactLineProps) {
  return (
    <div className="group/row flex min-w-0 items-center gap-1">
      <a href={href} className="min-w-0 truncate underline-offset-2 hover:underline">
        {value}
      </a>
      <CopyButton value={value} what={what} />
    </div>
  )
}

/**
 * Who ordered: the name, their order count, email and phone (Figma "Order page · Right column
 * review", change 6). The address is the Shipping address card's; Edit, Copy for courier, Call,
 * WhatsApp and Change customer sit behind the card's ⋯ menu.
 */
export default function CustomerCard({ order }: CustomerCardProps) {
  // Hooks
  const copy = useCopy(orderDetailContent)
  const moveCopy = useCopy(orderCustomerContent)
  const router = useRouter()
  const [editing, setEditing] = useState(false)
  const [changing, setChanging] = useState(false)
  const [chatting, setChatting] = useState(false)

  // Event handlers
  const handleCopyCourier = async () => {
    try {
      await navigator.clipboard.writeText(courierText(order))
      toast.success(c.copied(c.allDetails))
    } catch {
      toast.error(c.copy(c.allDetails.toLowerCase()))
    }
  }

  // Render logic
  const c = copy.customer
  const name = recipientName(order)
  const phone = orderPhone(order)
  const call = telUrl(phone)
  const wa = whatsappUrl(phone)
  const profileHref = order.customer ? `/customers/${order.customer.id}` : null

  return (
    <DataCard
      title={c.heading}
      // An imported order's contact and addresses can be corrected too; its lines and money
      // stay read-only (the Imported banner says so).
      menu={[
        { label: c.editCustomer, icon: Pencil, onSelect: () => setEditing(true) },
        {
          label: c.copyForCourier,
          icon: Copy,
          onSelect: handleCopyCourier,
          hidden: !courierText(order),
        },
        { label: c.call, icon: Phone, href: call ?? undefined, hidden: !call },
        { label: c.whatsapp, icon: WhatsappLogo, onSelect: () => setChatting(true), hidden: !wa },
        {
          label: moveCopy.change,
          icon: ArrowLeftRight,
          onSelect: () => setChanging(true),
          separatorBefore: true,
        },
      ]}
    >
      <div className="flex flex-col gap-4 text-body">
        <div className="flex min-w-0 flex-col gap-0.5">
          {profileHref ? (
            <Link
              href={profileHref}
              className="w-fit max-w-full truncate text-link underline-offset-2 hover:underline"
            >
              {name || order.email}
            </Link>
          ) : (
            <span className="truncate text-ink-strong">{name || order.email}</span>
          )}
          {order.customer ? (
            order.customerOrderNumber > 0 && order.email ? (
              <Link
                href={`${routes.orders.list()}?query=${encodeURIComponent(order.email)}`}
                className="w-fit text-link underline-offset-2 hover:underline"
              >
                {c.orderCount(order.customerOrderNumber, order.customerOrders)}
              </Link>
            ) : null
          ) : (
            <span className="text-muted-foreground">{c.guest}</span>
          )}
          {order.email ? (
            <ContactLine value={order.email} href={`mailto:${order.email}`} what={c.email} />
          ) : null}
          {phone ? (
            <ContactLine value={phoneForDisplay(phone)} href={`tel:${phone}`} what={c.phone} />
          ) : null}
        </div>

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
      {wa ? (
        <WhatsappChatDialog
          open={chatting}
          kind="order"
          id={order.id}
          onClose={() => setChatting(false)}
          onOpened={() => router.refresh()}
        />
      ) : null}
    </DataCard>
  )
}
