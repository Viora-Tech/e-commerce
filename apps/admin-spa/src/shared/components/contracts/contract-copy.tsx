'use client'

import type { ContractSnapshot, Signature } from '@commerce/core/contracts'
import { contractPageContent } from '@/data/contracts'
import { useCopy, useFormat } from '@/hooks/use-copy'
import ContractText from './contract-text'
import SignatureDrawing from './signature-drawing'

type ContractCopyProps = {
  snapshot: ContractSnapshot
  signed?: { name: string; signature: Signature; at: Date | string } | null | undefined
}

/** The boxed sheet: the contract's name and text, and once signed its signature, name and time. */
export default function ContractCopy({ snapshot, signed = null }: ContractCopyProps) {
  // Hooks
  const { copy } = useCopy(contractPageContent)
  const fmt = useFormat()

  // Render logic
  return (
    <div className="flex flex-col gap-3 rounded-lg border border-border bg-background p-5 sm:p-7">
      <h2 className="text-card-title text-ink-strong">{snapshot.name}</h2>
      <ContractText text={snapshot.text} />
      {signed ? (
        <div className="flex flex-col gap-0.5 pt-3">
          <SignatureDrawing signature={signed.signature} label={copy.signature(signed.name)} />
          <p className="text-body-strong text-ink-strong">{signed.name}</p>
          <p className="text-caption text-muted-foreground">{fmt.dateTime(signed.at)}</p>
        </div>
      ) : null}
    </div>
  )
}
