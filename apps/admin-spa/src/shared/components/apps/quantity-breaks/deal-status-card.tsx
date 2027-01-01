'use client'

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@commerce/ui/shadcn/select'
import DataCard from '@/components/layout/data-card'
import { quantityBreaksContent } from '@/data/quantity-breaks'
import { useCopy } from '@/hooks/use-copy'
import type { DealForm } from './deal-form'

type DealStatusCardProps = {
  status: DealForm['status']
  onChange: (status: DealForm['status']) => void
}

const STATUSES = ['active', 'disabled'] as const

/** Active or Paused, saved with the rest of the deal. */
export default function DealStatusCard({ status, onChange }: DealStatusCardProps) {
  // Hooks
  const { deal: copy } = useCopy(quantityBreaksContent)

  // Render logic
  return (
    <DataCard title={copy.status} className="h-auto" bodyClassName="flex flex-col gap-2">
      <Select value={status} onValueChange={(v) => onChange(v as DealForm['status'])}>
        <SelectTrigger aria-label={copy.status} className="w-full">
          <SelectValue>{copy.statusOptions[status]}</SelectValue>
        </SelectTrigger>
        <SelectContent>
          {STATUSES.map((s) => (
            <SelectItem key={s} value={s}>
              {copy.statusOptions[s]}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <p className="text-caption text-muted-foreground">{copy.statusHelp}</p>
    </DataCard>
  )
}
