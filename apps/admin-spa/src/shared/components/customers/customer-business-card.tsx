'use client'

import { Button } from '@commerce/ui/shadcn/button'
import { Field, FieldDescription, FieldError, FieldLabel } from '@commerce/ui/shadcn/field'
import { Input } from '@commerce/ui/shadcn/input'
import { useState } from 'react'
import { toast } from 'sonner'
import DataCard from '@/components/layout/data-card'
import Link from '@/components/layout/link'
import { customerCompanyContent } from '@/data/companies'
import { customerDetailContent } from '@/data/customers'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import { routes } from '@/lib/routes'
import CustomerCompanyDialog from './customer-company-dialog'

type CustomerBusinessCardProps = {
  customerId: string
  /** The company they buy for; its GSTIN and name show in place of the fields. */
  company: { id: string; name: string; gstin: string | null } | null
  gstin: string
  businessName: string
  /** Why the typed GSTIN is refused; null while it is blank or valid. */
  gstinError: string | null
  onChange: (next: { gstin?: string; businessName?: string }) => void
  /** After a company was linked or unlinked. */
  onCompanyChanged: () => void
}

/**
 * GSTIN and legal name for B2B invoices; the page's save bar saves them with the other edits.
 * A customer linked to a company shows "Company: X" with the company's GSTIN and name instead,
 * with Change and Unlink.
 */
export default function CustomerBusinessCard({
  customerId,
  company,
  gstin,
  businessName,
  gstinError,
  onChange,
  onCompanyChanged,
}: CustomerBusinessCardProps) {
  // Hooks
  const detail = useCopy(customerDetailContent)
  const copy = useCopy(customerCompanyContent)
  const [picking, setPicking] = useState(false)
  const [unlinking, setUnlinking] = useState(false)

  // Event handlers
  const handleUnlink = async () => {
    if (!company) return
    setUnlinking(true)
    try {
      await api.companies.removeContact({ companyId: company.id, customerId })
      toast.success(copy.unlinked)
      onCompanyChanged()
    } catch (err) {
      toast.error(errorText(err, copy.failed))
    } finally {
      setUnlinking(false)
    }
  }

  // Render logic
  const dialog = (
    <CustomerCompanyDialog
      customerId={customerId}
      currentId={company?.id ?? null}
      open={picking}
      onOpenChange={setPicking}
      onLinked={onCompanyChanged}
    />
  )

  if (company) {
    return (
      <DataCard title={detail.business.heading} bodyClassName="flex flex-col gap-3">
        <div className="flex flex-col gap-0.5">
          <span className="text-caption text-muted-foreground">{copy.company}</span>
          <Link
            href={routes.customers.company(company.id)}
            className="break-words text-body-strong text-ink-strong hover:underline"
          >
            {company.name}
          </Link>
        </div>
        <div className="flex flex-col gap-0.5">
          <span className="text-caption text-muted-foreground">{detail.business.gstin}</span>
          {company.gstin ? (
            <span className="font-mono text-body">{company.gstin}</span>
          ) : (
            <span className="text-body text-muted-foreground">{copy.noGstin}</span>
          )}
        </div>
        <p className="text-caption text-muted-foreground">{copy.fromCompany}</p>
        <div className="flex flex-wrap justify-end gap-1">
          <Button variant="ghost" size="sm" onClick={() => setPicking(true)}>
            {copy.change}
          </Button>
          <Button variant="ghost" size="sm" loading={unlinking} onClick={handleUnlink}>
            {copy.unlink}
          </Button>
        </div>
        {dialog}
      </DataCard>
    )
  }

  return (
    <DataCard
      title={detail.business.heading}
      bodyClassName="flex flex-col gap-4"
      action={
        <Button variant="ghost" size="sm" onClick={() => setPicking(true)}>
          {copy.link}
        </Button>
      }
    >
      <Field data-invalid={gstinError ? true : undefined}>
        <FieldLabel htmlFor="customer-gstin">{detail.business.gstin}</FieldLabel>
        <Input
          id="customer-gstin"
          value={gstin}
          maxLength={15}
          autoComplete="off"
          spellCheck={false}
          className="font-mono uppercase placeholder:font-sans placeholder:normal-case"
          placeholder={detail.business.gstinPlaceholder}
          aria-invalid={gstinError ? true : undefined}
          onChange={(e) => onChange({ gstin: e.target.value })}
        />
        {gstinError ? <FieldError>{gstinError}</FieldError> : null}
      </Field>
      <Field>
        <FieldLabel htmlFor="customer-business-name">{detail.business.businessName}</FieldLabel>
        <Input
          id="customer-business-name"
          value={businessName}
          maxLength={120}
          placeholder={detail.business.businessNamePlaceholder}
          onChange={(e) => onChange({ businessName: e.target.value })}
        />
        <FieldDescription>{detail.business.hint}</FieldDescription>
      </Field>
      {dialog}
    </DataCard>
  )
}
