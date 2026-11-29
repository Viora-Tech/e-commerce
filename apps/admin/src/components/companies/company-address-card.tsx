'use client'

import { Button } from '@commerce/ui/shadcn/button'
import { useState } from 'react'
import CopyButton from '@/components/fields/copy-button'
import DataCard from '@/components/layout/data-card'
import { companyPageContent } from '@/data/companies'
import { useCopy } from '@/hooks/use-copy'
import { addressLines } from '@/lib/address'
import CompanyAddressDialog from './company-address-dialog'
import type { CompanyDetail } from './company-types'

type CompanyAddressCardProps = {
  company: CompanyDetail
  kind: 'billingAddress' | 'shippingAddress'
  onChanged: () => void
}

/** The company's billing or shipping address, with Add or Edit. */
export default function CompanyAddressCard({ company, kind, onChanged }: CompanyAddressCardProps) {
  // Hooks
  const { address: copy } = useCopy(companyPageContent)
  const [editing, setEditing] = useState(false)

  // Render logic
  const address = company[kind]
  const heading = kind === 'billingAddress' ? copy.billing : copy.shipping
  const lines = address ? addressLines(address) : []

  return (
    <DataCard
      title={heading}
      action={
        <Button variant="ghost" size="sm" onClick={() => setEditing(true)}>
          {address ? copy.edit : copy.add}
        </Button>
      }
    >
      {address ? (
        <div className="flex items-start justify-between gap-2">
          <address className="min-w-0 text-body not-italic">
            {lines.map((l) => (
              <p key={l} className="break-words">
                {l}
              </p>
            ))}
          </address>
          <CopyButton value={lines.join('\n')} what={heading} visible />
        </div>
      ) : (
        <p className="text-body text-muted-foreground">{copy.none}</p>
      )}
      {editing ? (
        <CompanyAddressDialog
          companyId={company.id}
          kind={kind}
          heading={heading}
          address={address}
          onClose={() => setEditing(false)}
          onSaved={onChanged}
        />
      ) : null}
    </DataCard>
  )
}
