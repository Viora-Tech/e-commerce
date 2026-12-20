'use client'

import { Plus } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { useState } from 'react'
import ContractsSwitchCard from '@/components/contracts/contracts-switch-card'
import ProoflyListPage from '@/components/layout/proofly-list-page'
import { companiesContent } from '@/data/companies'
import { useCopy } from '@/hooks/use-copy'
import { routes } from '@/lib/routes'
import CompaniesList from './companies-list'
import type { CompanyRow } from './company-types'

type CompaniesPageProps = { companies: CompanyRow[]; contractsOn: boolean }

/** Customers › Companies: the header with Add company, the contracts switch, then the list. */
export default function CompaniesPage({ companies, contractsOn }: CompaniesPageProps) {
  // Hooks
  const copy = useCopy(companiesContent)
  const [adding, setAdding] = useState(false)

  return (
    <ProoflyListPage
      title={copy.title}
      summary={copy.summary(companies.length)}
      back={{ label: copy.back, href: routes.customers.list() }}
      actions={
        <Button onClick={() => setAdding(true)}>
          <Plus />
          {copy.add}
        </Button>
      }
      controls={<ContractsSwitchCard enabled={contractsOn} />}
    >
      <CompaniesList initial={companies} adding={adding} onAddingChange={setAdding} />
    </ProoflyListPage>
  )
}
