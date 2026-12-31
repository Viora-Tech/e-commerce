'use client'

import { WARRANTY_PROBLEMS, type WarrantyProblem } from '@commerce/core/returns'
import { Trash2 } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { Field, FieldLabel } from '@commerce/ui/shadcn/field'
import { Input } from '@commerce/ui/shadcn/input'
import { Textarea } from '@commerce/ui/shadcn/textarea'
import type { ReactNode } from 'react'
import OptionSelect from '@/components/landed-cost/option-select'
import DataCard from '@/components/layout/data-card'
import { createClaimContent, warrantyDetailContent } from '@/data/warranty-claims'
import { useCopy } from '@/hooks/use-copy'

/** One faulty piece: its order line and what the customer said about it. */
export type ClaimPiece = {
  key: string
  lineId: string
  problem: WarrantyProblem
  serial: string
  note: string
}

type ClaimPieceCardProps = {
  piece: ClaimPiece
  title: string
  onChange: (change: Partial<ClaimPiece>) => void
  /** Set for a second piece of the same product. */
  onRemove?: (() => void) | undefined
  /** Under the fields: the photos, while there is a single piece. */
  children?: ReactNode
}

/** What is wrong with one piece, its serial number and a note. */
export default function ClaimPieceCard({
  piece,
  title,
  onChange,
  onRemove,
  children,
}: ClaimPieceCardProps) {
  // Hooks
  const copy = useCopy(createClaimContent)
  const { problem: words } = useCopy(warrantyDetailContent)

  // Render logic
  const id = `claim-${piece.key}`

  return (
    <DataCard
      title={title}
      bodyClassName="flex flex-col gap-4"
      action={
        onRemove ? (
          <Button variant="ghost" size="sm" onClick={onRemove}>
            <Trash2 aria-hidden="true" />
            {copy.removePiece}
          </Button>
        ) : undefined
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field>
          <FieldLabel htmlFor={`${id}-problem`}>{copy.what}</FieldLabel>
          <OptionSelect<WarrantyProblem>
            id={`${id}-problem`}
            options={WARRANTY_PROBLEMS}
            labels={words.labels}
            value={piece.problem}
            onChange={(problem) => onChange({ problem })}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor={`${id}-serial`}>{copy.serial}</FieldLabel>
          <Input
            id={`${id}-serial`}
            className="font-mono"
            maxLength={100}
            value={piece.serial}
            onChange={(e) => onChange({ serial: e.target.value })}
          />
        </Field>
      </div>
      <Field>
        <FieldLabel htmlFor={`${id}-note`}>{copy.note}</FieldLabel>
        <Textarea
          id={`${id}-note`}
          rows={3}
          maxLength={1000}
          value={piece.note}
          onChange={(e) => onChange({ note: e.target.value })}
        />
      </Field>
      {children}
    </DataCard>
  )
}
