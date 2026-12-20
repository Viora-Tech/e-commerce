'use client'

import { CheckIcon } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import DataCard from '@/components/layout/data-card'
import { contractFormContent, contractsContent } from '@/data/contracts'
import { useCopy } from '@/hooks/use-copy'
import { termsLabel } from './contract-labels'

type ContractGetsCardProps = {
  hasPrices: boolean
  paymentTerms: string
  /** The draft order's number ("D12"), when one is sent along. */
  draftOrderRef: string | null
  busy: boolean
  onPreview: () => void
}

/** "What they get": a short list of what the company will see, with Preview. */
export default function ContractGetsCard({
  hasPrices,
  paymentTerms,
  draftOrderRef,
  busy,
  onPreview,
}: ContractGetsCardProps) {
  // Hooks
  const { gets: copy } = useCopy(contractFormContent)
  const shared = useCopy(contractsContent)

  // Render logic
  const items = [
    copy.text,
    ...(hasPrices ? [copy.prices] : []),
    copy.terms(termsLabel(shared.terms, paymentTerms, shared.notSet)),
    ...(draftOrderRef ? [copy.order(draftOrderRef)] : []),
  ]

  return (
    <DataCard
      title={copy.heading}
      action={
        <Button variant="ghost" size="sm" disabled={busy} onClick={onPreview}>
          {copy.preview}
        </Button>
      }
    >
      <ul className="flex flex-col gap-3">
        {items.map((item) => (
          <li key={item} className="flex items-center gap-2 text-body text-foreground">
            <CheckIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            {item}
          </li>
        ))}
      </ul>
    </DataCard>
  )
}
