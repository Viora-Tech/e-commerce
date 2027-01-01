'use client'

import { Button } from '@commerce/ui/shadcn/button'
import CopyButton from '@/components/fields/copy-button'
import DataCard from '@/components/layout/data-card'
import { companyPageContent } from '@/data/companies'
import { useCopy } from '@/hooks/use-copy'
import type { CompanyDetail } from './company-types'

type CompanyDetailsCardProps = {
  company: CompanyDetail
  onEdit: () => void
}

/** The Company card: name and GSTIN, with Edit. */
export default function CompanyDetailsCard({ company, onEdit }: CompanyDetailsCardProps) {
  // Hooks
  const { details: copy } = useCopy(companyPageContent)

  return (
    <DataCard
      title={copy.heading}
      action={
        <Button variant="ghost" size="sm" onClick={onEdit}>
          {copy.edit}
        </Button>
      }
      bodyClassName="flex flex-col gap-3"
    >
      <div className="flex flex-col gap-0.5">
        <span className="text-caption text-muted-foreground">{copy.name}</span>
        <span className="break-words text-body text-ink-strong">{company.name}</span>
      </div>
      <div className="flex flex-col gap-0.5">
        <span className="text-caption text-muted-foreground">{copy.gstin}</span>
        {company.gstin ? (
          <span className="flex items-center justify-between gap-2">
            <span className="font-mono text-body">{company.gstin}</span>
            <CopyButton value={company.gstin} what={copy.gstin} visible />
          </span>
        ) : (
          <span className="text-body text-muted-foreground">{copy.noGstin}</span>
        )}
      </div>
    </DataCard>
  )
}
