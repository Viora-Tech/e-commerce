import StatusChip from '@/components/layout/status-chip'
import { claimGuardContent } from '@/data/claim-guard'
import { useCopy } from '@/hooks/use-copy'

type ClaimRiskChipProps = {
  risk: { claims: number; returns: number; risky: boolean } | null | undefined
  /** Print the counts after the chip as well as in its hover text. */
  withCounts?: boolean
}

/** "Check this customer": two or more claims or returns in a year. A warning only, never a block. */
export default function ClaimRiskChip({ risk, withCounts = false }: ClaimRiskChipProps) {
  // Hooks
  const { risk: copy } = useCopy(claimGuardContent)

  // Early returns
  if (!risk?.risky) return null

  // Render logic
  const counts = copy.counts(risk.claims, risk.returns)

  return (
    <span className="inline-flex flex-wrap items-center gap-2" title={counts}>
      <StatusChip tone="attention">{copy.badge}</StatusChip>
      {withCounts ? <span className="text-caption text-muted-foreground">{counts}</span> : null}
    </span>
  )
}
