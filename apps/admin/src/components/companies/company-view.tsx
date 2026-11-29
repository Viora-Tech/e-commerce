'use client'

import { useRouter } from 'next/navigation'
import { useState } from 'react'
import ProoflyDetailPage from '@/components/layout/proofly-detail-page'
import CompanyAddressCard from './company-address-card'
import CompanyContactsCard from './company-contacts-card'
import CompanyDetailsCard from './company-details-card'
import CompanyFormDialog from './company-form-dialog'
import CompanyHeader from './company-header'
import CompanyNoteCard from './company-note-card'
import CompanyOrdersCard from './company-orders-card'
import CompanySummaryStrip from './company-summary-strip'
import type { CompanyDetail } from './company-types'

type CompanyViewProps = { company: CompanyDetail }

/**
 * The company page, in the customer page's layout: the summary strip, contacts and their latest
 * orders on the left; the Company card (name, GSTIN), billing and shipping address and the note on
 * the right. Delete is in the header's More actions.
 */
export default function CompanyView({ company }: CompanyViewProps) {
  // Hooks
  const router = useRouter()
  const [editing, setEditing] = useState(false)

  // Helpers
  const refresh = () => router.refresh()

  return (
    <ProoflyDetailPage
      header={
        <>
          <CompanyHeader company={company} onEdit={() => setEditing(true)} />
          <CompanySummaryStrip company={company} />
        </>
      }
      main={
        <>
          <CompanyContactsCard company={company} onChanged={refresh} />
          <CompanyOrdersCard company={company} />
        </>
      }
      side={
        <>
          <CompanyDetailsCard company={company} onEdit={() => setEditing(true)} />
          <CompanyAddressCard company={company} kind="billingAddress" onChanged={refresh} />
          <CompanyAddressCard company={company} kind="shippingAddress" onChanged={refresh} />
          <CompanyNoteCard key={company.note ?? ''} company={company} onChanged={refresh} />
        </>
      }
    >
      {editing ? (
        <CompanyFormDialog open onOpenChange={setEditing} company={company} onSaved={refresh} />
      ) : null}
    </ProoflyDetailPage>
  )
}
