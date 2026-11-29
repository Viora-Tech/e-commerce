'use client'

import { Plus } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { useState } from 'react'
import ProoflyListPage from '@/components/layout/proofly-list-page'
import { companiesContent } from '@/data/companies'
import { useCopy } from '@/hooks/use-copy'
import { routes } from '@/lib/routes'
import CompaniesList from './companies-list'
import type { CompanyRow } from './company-types'

type CompaniesPageProps = { companies: CompanyRow[] }

/** Customers › Companies: the header with Add company, then the list. */
export default function CompaniesPage({ companies }: CompaniesPageProps) {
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
    >
      <CompaniesList initial={companies} adding={adding} onAddingChange={setAdding} />
    </ProoflyListPage>
  )
}
