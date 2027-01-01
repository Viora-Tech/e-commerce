'use client'

import {
  CreditCard,
  FileText,
  ImageIcon,
  Package,
  PanelBottom,
  PanelTop,
  ReceiptIcon,
  ShoppingCart,
  Truck,
  UserRound,
} from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import type { ComponentType } from 'react'
import Link from '@/components/layout/link'
import { checkoutEditorContent } from '@/data/checkout-settings'
import { useCopy } from '@/hooks/use-copy'
import { routes } from '@/lib/routes'

/** The Settings panel card a section's look lives in (`CheckoutBrandingFields` ids). */
export type CheckoutSettingsTarget = 'checkout-look' | 'checkout-summary' | 'gstin'

type CheckoutSectionsPanelProps = {
  /** Opens the Settings panel at the card that styles the section. */
  onOpen: (target: CheckoutSettingsTarget) => void
}

type Row = {
  label: string
  Icon: ComponentType<{ className?: string; 'aria-hidden'?: boolean }>
  target: CheckoutSettingsTarget
  /** A child row, indented under its group's first row. */
  child?: boolean
}

/**
 * The checkout editor's Sections panel, as Shopify's: the checkout's parts by area (Header,
 * Main, Order summary, Footer). A row opens the Settings card that styles it; what each section
 * asks for (fields, wording, rules) is set in Checkout settings, linked at the foot.
 */
export default function CheckoutSectionsPanel({ onOpen }: CheckoutSectionsPanelProps) {
  // Hooks
  const copy = useCopy(checkoutEditorContent)

  // Render logic
  const s = copy.sections
  const groups: { title: string; rows: Row[] }[] = [
    { title: s.header, rows: [{ label: s.logo, Icon: ImageIcon, target: 'checkout-look' }] },
    {
      title: s.main,
      rows: [
        { label: s.contact, Icon: UserRound, target: 'checkout-look' },
        { label: s.delivery, Icon: Truck, target: 'checkout-look' },
        { label: s.shipping, Icon: Package, target: 'checkout-look', child: true },
        { label: s.payment, Icon: CreditCard, target: 'gstin' },
        { label: s.payNow, Icon: ReceiptIcon, target: 'checkout-look', child: true },
      ],
    },
    {
      title: s.summary,
      rows: [
        { label: s.items, Icon: ShoppingCart, target: 'checkout-summary' },
        { label: s.total, Icon: PanelTop, target: 'checkout-summary', child: true },
      ],
    },
    { title: s.footer, rows: [{ label: s.policies, Icon: PanelBottom, target: 'gstin' }] },
  ]

  return (
    <div className="flex flex-col gap-1 p-2">
      <p className="px-2 pt-1 pb-2 text-body-strong text-ink-strong">{s.heading}</p>
      {groups.map((g) => (
        <div key={g.title} className="flex flex-col border-t border-border py-2 first:border-t-0">
          <p className="px-2 pb-1 text-caption font-medium text-muted-foreground">{g.title}</p>
          {g.rows.map((r) => (
            <button
              key={r.label}
              type="button"
              onClick={() => onOpen(r.target)}
              className={`flex h-8 items-center gap-2 rounded-md pr-2 text-left text-body text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${r.child ? 'pl-8' : 'pl-2'}`}
            >
              <r.Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
              <span className="truncate">{r.label}</span>
            </button>
          ))}
        </div>
      ))}
      <div className="flex flex-col gap-2 border-t border-border px-2 pt-3">
        <p className="text-caption text-muted-foreground">{s.fieldsHint}</p>
        <Button
          variant="outline"
          size="sm"
          className="self-start"
          nativeButton={false}
          render={<Link href={routes.settings.checkout()} />}
        >
          <FileText aria-hidden="true" />
          {s.openSettings}
        </Button>
      </div>
    </div>
  )
}
