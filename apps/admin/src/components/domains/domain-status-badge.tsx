import type { DomainView } from '@commerce/core'
import { cn } from '@commerce/ui/lib/utils'
import StatusChip from '@/components/layout/status-chip'
import { domainCertificateContent, domainEdgeContent, domainsContent } from '@/data/domains'
import { useCopy } from '@/hooks/use-copy'

type DomainStatusBadgeProps = {
  domain: Pick<DomainView, 'status' | 'sslStatus' | 'sslReason' | 'heldElsewhere'>
  /**
   * `chip` (default): the admin's status chip with its dot. `pill`: Shopify's domain badge, a
   * filled 1.25rem pill with no border or dot (the list and the domain page).
   */
  variant?: 'chip' | 'pill'
}

type Tone = 'success' | 'attention' | 'danger' | 'info'

/** Shopify's filled badge, from our tokens: the tone's border colour as the fill. */
const PILL: Record<Tone, string> = {
  success: 'bg-success-border',
  attention: 'bg-warning-border',
  danger: 'bg-danger-border',
  info: 'bg-info-border',
}

/** One badge for DNS and SSL together, worst state first, as Shopify shows it. */
function domainStatus(
  d: DomainStatusBadgeProps['domain'],
  copy: typeof domainsContent,
  certificate: typeof domainCertificateContent,
  edge: typeof domainEdgeContent,
): { label: string; tone: Tone } {
  if (d.heldElsewhere) return { label: edge.badgeHeld, tone: 'danger' }
  if (d.status === 'failed') return { label: copy.status.failed, tone: 'danger' }
  if (d.status === 'pending') return { label: copy.status.pending, tone: 'attention' }
  if (d.sslStatus === 'failed') {
    return d.sslReason === 'dns'
      ? { label: certificate.badgeWaitingDns, tone: 'attention' }
      : { label: certificate.badgeFailed, tone: 'danger' }
  }
  if (d.sslStatus === 'issuing') return { label: copy.status.sslIssuing, tone: 'info' }
  if (d.sslStatus === 'pending') return { label: copy.status.sslPending, tone: 'info' }
  return { label: copy.status.connected, tone: 'success' }
}

/** Status pill for a domain row or header. */
export default function DomainStatusBadge({ domain, variant = 'chip' }: DomainStatusBadgeProps) {
  // Hooks
  const copy = useCopy(domainsContent)
  const certificate = useCopy(domainCertificateContent)
  const edge = useCopy(domainEdgeContent)

  // Render logic
  const { label, tone } = domainStatus(domain, copy, certificate, edge)

  return (
    <StatusChip
      tone={tone}
      dot={variant === 'chip'}
      className={
        variant === 'pill' ? cn('h-5 rounded-lg border-transparent px-1.5', PILL[tone]) : undefined
      }
    >
      {label}
    </StatusChip>
  )
}
