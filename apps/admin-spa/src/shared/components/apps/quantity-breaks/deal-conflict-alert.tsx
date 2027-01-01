'use client'

import Link from '@/components/layout/link'
import { quantityBreaksContent } from '@/data/quantity-breaks'
import { useCopy } from '@/hooks/use-copy'
import { routes } from '@/lib/routes'

export type DealConflict = { dealId: string; name: string }

type DealConflictAlertProps = { conflict: DealConflict }

/** Why the deal was not saved: another live deal has one of its products, with a link to it. */
export default function DealConflictAlert({ conflict }: DealConflictAlertProps) {
  // Hooks
  const { deal: copy } = useCopy(quantityBreaksContent)

  // Render logic
  return (
    <div
      role="alert"
      className="flex flex-col gap-1 rounded-lg border border-warning/40 bg-warning-soft px-4 py-3 text-body"
    >
      <p className="font-medium">{copy.conflictTitle}</p>
      <p>{copy.conflictBody(conflict.name)}</p>
      <Link
        href={routes.apps.page('quantity-breaks', 'deals', conflict.dealId)}
        className="self-start font-medium underline underline-offset-4"
      >
        {copy.conflictOpen}
      </Link>
    </div>
  )
}
