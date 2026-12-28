'use client'

import type { FormStatus } from '@commerce/plugin-forms/types'
import StatusChip from '@/components/layout/status-chip'
import { formsContent } from '@/data/forms'
import { useCopy } from '@/hooks/use-copy'

type FormStatusChipProps = { status: FormStatus }

const TONE = { draft: 'neutral', active: 'success', closed: 'attention' } as const

/** A form's Draft, Live or Closed chip. */
export default function FormStatusChip({ status }: FormStatusChipProps) {
  // Hooks
  const copy = useCopy(formsContent.statuses)

  // Render logic
  return <StatusChip tone={TONE[status]}>{copy[status]}</StatusChip>
}
