'use client'

import { Building2 } from '@commerce/ui/icons'
import { FieldDescription } from '@commerce/ui/shadcn/field'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import type { CompanyRow } from '@/components/companies/company-types'
import FormDialog from '@/components/layout/form-dialog'
import IconBadge from '@/components/layout/icon-badge'
import RecordCombobox from '@/components/pickers/record-combobox'
import { TILE } from '@/components/status/tile-tone'
import { customerCompanyContent } from '@/data/companies'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'

type CustomerCompanyDialogProps = {
  customerId: string
  /** The company they are linked to now, left out of the choice. */
  currentId: string | null
  open: boolean
  onOpenChange: (open: boolean) => void
  onLinked: () => void
}

const SEARCH_DEBOUNCE_MS = 250

/** Pick one of the store's companies and make the customer its contact. */
export default function CustomerCompanyDialog({
  customerId,
  currentId,
  open,
  onOpenChange,
  onLinked,
}: CustomerCompanyDialogProps) {
  // Hooks
  const copy = useCopy(customerCompanyContent)
  const [search, setSearch] = useState('')
  const [results, setResults] = useState<CompanyRow[] | null>(null)
  const [picked, setPicked] = useState<CompanyRow | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!open) return
    let cancelled = false
    const term = search.trim()
    const t = setTimeout(
      () => {
        api.companies
          .list(term ? { search: term } : undefined)
          .then((r) => {
            if (!cancelled) setResults(r.filter((c) => c.id !== currentId))
          })
          .catch(() => {
            if (!cancelled) setResults([])
          })
      },
      term ? SEARCH_DEBOUNCE_MS : 0,
    )
    return () => {
      cancelled = true
      clearTimeout(t)
    }
  }, [open, search, currentId])

  // Event handlers
  const handleOpenChange = (next: boolean) => {
    onOpenChange(next)
    if (!next) {
      setPicked(null)
      setSearch('')
    }
  }

  const handleSubmit = async () => {
    if (!picked) return
    setSaving(true)
    try {
      await api.companies.addContact({ companyId: picked.id, customerId })
      toast.success(copy.linked)
      handleOpenChange(false)
      onLinked()
    } catch (err) {
      toast.error(errorText(err, copy.failed))
    } finally {
      setSaving(false)
    }
  }

  // Render logic
  const status =
    results === null
      ? copy.searching
      : results.length === 0
        ? search.trim()
          ? copy.none
          : copy.noCompanies
        : null

  return (
    <FormDialog
      open={open}
      onOpenChange={handleOpenChange}
      title={copy.pickTitle}
      description={copy.pickBody}
      submitLabel={copy.link}
      cancelLabel={copy.cancel}
      busy={saving}
      submitDisabled={!picked}
      onSubmit={handleSubmit}
    >
      <div className="flex flex-col gap-2">
        <RecordCombobox
          list="panel"
          id="customer-company-search"
          placeholder={copy.search}
          ariaLabel={copy.search}
          query={search}
          onQueryChange={setSearch}
          items={results ?? []}
          itemKey={(c) => c.id}
          isSelected={(c) => picked?.id === c.id}
          onPick={setPicked}
          status={status}
          listClassName="max-h-64"
          renderItem={(c) => (
            <>
              <IconBadge icon={Building2} tone={TILE.customers} size="sm" />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-body text-foreground">{c.name}</span>
                {c.gstin ? (
                  <span className="truncate font-mono text-caption text-muted-foreground">
                    {c.gstin}
                  </span>
                ) : null}
              </span>
            </>
          )}
        />
        <FieldDescription>{copy.fromCompany}</FieldDescription>
      </div>
    </FormDialog>
  )
}
