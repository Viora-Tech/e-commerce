'use client'

import { Button } from '@commerce/ui/shadcn/button'
import { Textarea } from '@commerce/ui/shadcn/textarea'
import { useState } from 'react'
import { toast } from 'sonner'
import DataCard from '@/components/layout/data-card'
import { companyPageContent } from '@/data/companies'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import type { CompanyDetail } from './company-types'

type CompanyNoteCardProps = {
  company: CompanyDetail
  onChanged: () => void
}

/** One internal note per company, saved by its own button once changed. */
export default function CompanyNoteCard({ company, onChanged }: CompanyNoteCardProps) {
  // Hooks
  const { note: copy } = useCopy(companyPageContent)
  const [value, setValue] = useState(company.note ?? '')
  const [saving, setSaving] = useState(false)

  // Event handlers
  const handleSave = async () => {
    setSaving(true)
    try {
      await api.companies.update({ id: company.id, note: value.trim() || null })
      toast.success(copy.saved)
      onChanged()
    } catch (err) {
      toast.error(errorText(err, copy.failed))
    } finally {
      setSaving(false)
    }
  }

  // Render logic
  const dirty = value.trim() !== (company.note ?? '').trim()

  return (
    <DataCard
      title={copy.heading}
      footer={
        dirty ? (
          <Button size="sm" loading={saving} disabled={saving} onClick={handleSave}>
            {copy.save}
          </Button>
        ) : null
      }
    >
      <Textarea
        value={value}
        onChange={(e) => setValue(e.target.value)}
        placeholder={copy.placeholder}
        rows={3}
        maxLength={5000}
        aria-label={copy.heading}
      />
    </DataCard>
  )
}
