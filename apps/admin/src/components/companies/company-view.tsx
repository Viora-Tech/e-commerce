'use client'

import { useState } from 'react'
import CompanyContractsCard from '@/components/contracts/company-contracts-card'
import CompanyOrdersTable from '@/components/contracts/company-orders-table'
import CompanyTermsCard from '@/components/contracts/company-terms-card'
import type { ContractOverview } from '@/components/contracts/contract-types'
import ProoflyDetailPage from '@/components/layout/proofly-detail-page'
import { useRouter } from '@/lib/navigation'
import CompanyAddressCard from './company-address-card'
import CompanyContactsCard from './company-contacts-card'
import CompanyDetailsCard from './company-details-card'
import CompanyFormDialog from './company-form-dialog'
import CompanyHeader from './company-header'
import CompanyNoteCard from './company-note-card'
import CompanyOrdersCard from './company-orders-card'
import CompanySummaryStrip from './company-summary-strip'
import type { CompanyDetail } from './company-types'

type CompanyViewProps = {
  company: CompanyDetail
  /** The company's contracts; null while the store does not use them. */
  contracts: ContractOverview | null
}

/**
 * The company page, in the customer page's layout: the summary strip, contacts and their latest
 * orders on the left; the Company card (name, GSTIN), billing and shipping address and the note on
 * the right. Delete is in the header's More actions. A store that uses contracts also gets the
 * Contracts and Payment terms cards, and its contacts move to the right.
 */
export default function CompanyView({ company, contracts }: CompanyViewProps) {
  // Hooks
  const router = useRouter()
  const [editing, setEditing] = useState(false)

  // Helpers
  const refresh = () => router.refresh()

  // Render logic
  const contacts = (
    <CompanyContactsCard
      company={company}
      signerIds={contracts?.signerIds ?? null}
      onChanged={refresh}
    />
  )

  return (
    <ProoflyDetailPage
      header={
        <>
          <CompanyHeader
            company={company}
            canDelete={!contracts?.contracts.some((c) => c.status === 'signed')}
            onEdit={() => setEditing(true)}
          />
          <CompanySummaryStrip company={company} contracts={contracts} />
        </>
      }
      main={
        contracts ? (
          <>
            <CompanyContractsCard companyId={company.id} contracts={contracts.contracts} />
            <CompanyOrdersTable company={company} dues={contracts.dues} />
          </>
        ) : (
          <>
            {contacts}
            <CompanyOrdersCard company={company} />
          </>
        )
      }
      side={
        <>
          <CompanyDetailsCard company={company} onEdit={() => setEditing(true)} />
          {contracts ? <CompanyTermsCard terms={contracts.terms} /> : null}
          {contracts ? contacts : null}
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
