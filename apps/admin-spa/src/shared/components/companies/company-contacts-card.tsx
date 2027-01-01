'use client'

import { FileEdit, Plus, Trash2, X } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { useState } from 'react'
import { toast } from 'sonner'
import CustomerAvatar from '@/components/customers/customer-avatar'
import CustomerPicker, { type PickedCustomer } from '@/components/customers/customer-picker'
import ActionMenu from '@/components/layout/action-menu'
import DataCard from '@/components/layout/data-card'
import EmptyState from '@/components/layout/empty-state'
import FormDialog from '@/components/layout/form-dialog'
import Link from '@/components/layout/link'
import { companyPageContent } from '@/data/companies'
import { companyContractsContent } from '@/data/contracts'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import { routes } from '@/lib/routes'
import type { CompanyDetail } from './company-types'

type CompanyContactsCardProps = {
  company: CompanyDetail
  /** The contacts who sign contracts; null while the store does not use contracts. */
  signerIds?: string[] | null
  onChanged: () => void
}

/** The customers who buy for the company, each a link, with Add contact and remove. */
export default function CompanyContactsCard({
  company,
  signerIds = null,
  onChanged,
}: CompanyContactsCardProps) {
  // Hooks
  const { contacts: copy } = useCopy(companyPageContent)
  const { contacts: signing } = useCopy(companyContractsContent)
  const [adding, setAdding] = useState(false)
  const [picked, setPicked] = useState<PickedCustomer | null>(null)
  const [busy, setBusy] = useState<string | null>(null)

  // Event handlers
  const handleOpenChange = (open: boolean) => {
    setAdding(open)
    if (!open) setPicked(null)
  }

  const handleAdd = async () => {
    if (!picked) return
    setBusy('add')
    try {
      await api.companies.addContact({ companyId: company.id, customerId: picked.id })
      toast.success(copy.added)
      handleOpenChange(false)
      onChanged()
    } catch (err) {
      toast.error(errorText(err, copy.failed))
    } finally {
      setBusy(null)
    }
  }

  const handleRemove = async (customerId: string) => {
    setBusy(customerId)
    try {
      await api.companies.removeContact({ companyId: company.id, customerId })
      toast.success(copy.removed)
      onChanged()
    } catch (err) {
      toast.error(errorText(err, copy.failed))
    } finally {
      setBusy(null)
    }
  }

  const handleSigner = async (customerId: string, signs: boolean) => {
    setBusy(customerId)
    try {
      await api.companyContracts.setSigner({ companyId: company.id, customerId, signs })
      toast.success(signing.changed)
      onChanged()
    } catch (err) {
      toast.error(errorText(err, signing.failed))
    } finally {
      setBusy(null)
    }
  }

  // Render logic
  const contacts = company.contacts

  return (
    <DataCard
      title={copy.heading}
      count={contacts.length}
      flush={contacts.length > 0}
      action={
        <Button variant="outline" size="sm" onClick={() => setAdding(true)}>
          <Plus />
          {copy.add}
        </Button>
      }
    >
      {contacts.length === 0 ? (
        <EmptyState variant="plain" size="sm" body={copy.empty} />
      ) : (
        <ul className="flex flex-col divide-y divide-border">
          {contacts.map((c) => {
            const label = c.name || c.email || copy.unnamed
            const signs = signerIds?.includes(c.id) ?? false
            return (
              <li key={c.id} className="flex items-center gap-3 px-4 py-3">
                <CustomerAvatar name={c.name} email={c.email} className="size-8 text-caption" />
                <span className="flex min-w-0 flex-1 flex-col">
                  <Link
                    href={routes.customers.detail(c.id)}
                    className="truncate text-body-strong text-ink-strong hover:underline"
                  >
                    {label}
                  </Link>
                  {c.name && c.email ? (
                    <span className="truncate text-caption text-muted-foreground">{c.email}</span>
                  ) : null}
                </span>
                <span className="shrink-0 text-caption text-muted-foreground tabular-nums">
                  {signerIds ? (signs ? signing.signs : null) : copy.orders(c.orderCount)}
                </span>
                {signerIds ? (
                  <ActionMenu
                    label={signing.actions(label)}
                    disabled={busy !== null}
                    loading={busy === c.id}
                    items={[
                      {
                        label: signs ? signing.stopSigner : signing.makeSigner,
                        icon: signs ? X : FileEdit,
                        onSelect: () => handleSigner(c.id, !signs),
                      },
                      {
                        label: signing.remove,
                        icon: Trash2,
                        destructive: true,
                        onSelect: () => handleRemove(c.id),
                      },
                    ]}
                  />
                ) : (
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={copy.remove(label)}
                    loading={busy === c.id}
                    disabled={busy !== null}
                    onClick={() => handleRemove(c.id)}
                  >
                    <X />
                  </Button>
                )}
              </li>
            )
          })}
        </ul>
      )}
      <FormDialog
        open={adding}
        onOpenChange={handleOpenChange}
        title={copy.addTitle}
        description={copy.addBody}
        submitLabel={copy.link}
        cancelLabel={copy.cancel}
        busy={busy === 'add'}
        submitDisabled={!picked}
        onSubmit={handleAdd}
      >
        <CustomerPicker id="company-contact" value={picked} onPick={setPicked} />
      </FormDialog>
    </DataCard>
  )
}
