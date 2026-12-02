'use client'

import type { DomainView } from '@commerce/core'
import { RefreshCw } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import SettingsCard from '@/components/settings/settings-card'
import { domainEdgeContent, domainStatusCardContent, domainsContent } from '@/data/domains'
import { useCopy } from '@/hooks/use-copy'
import { formatDateTime } from '@/lib/format-date'
import DnsRecordsTable from './dns-records-table'
import DomainCheckRow from './domain-check-row'
import DomainSslSection from './domain-ssl-section'
import DomainStatusBanner, { type DomainBannerTone } from './domain-status-banner'

type DomainChecksCardProps = {
  domain: DomainView
  canManage: boolean
  checking: boolean
  onVerify: () => void
  onChange: (next: DomainView) => void
  /** The connection line in words (held elsewhere, still settling, connected, failed). */
  connectionText: string
  /** Cloudflare has the row but has not confirmed it yet. */
  unconfirmed: boolean
}

/**
 * Shopify's domain status card: a banner (globe with a tick, amber or red while it is not done)
 * over the checklist, DNS records pointing here, the domain live, the certificate issued. A
 * platform domain shows only the certificate row. No region grid: we do not check regions.
 */
export default function DomainChecksCard({
  domain,
  canManage,
  checking,
  onVerify,
  onChange,
  connectionText,
  unconfirmed,
}: DomainChecksCardProps) {
  // Hooks
  const copy = useCopy(domainsContent.detail)
  const edge = useCopy(domainEdgeContent)
  const banner = useCopy(domainStatusCardContent)

  // Render logic
  const isCustom = domain.kind === 'custom'
  const dnsState =
    domain.status === 'active' ? 'done' : domain.status === 'failed' ? 'failed' : 'waiting'
  const liveState =
    domain.heldElsewhere || domain.status === 'failed'
      ? 'failed'
      : domain.status === 'active' && !unconfirmed
        ? 'done'
        : 'waiting'
  const sslState =
    domain.heldElsewhere || (domain.status === 'active' && domain.sslStatus === 'failed')
      ? 'failed'
      : domain.status === 'active' && domain.sslStatus === 'active'
        ? 'done'
        : 'waiting'
  const states = isCustom ? [dnsState, liveState, sslState] : [sslState]
  const tone: DomainBannerTone = states.includes('failed')
    ? 'danger'
    : states.every((st) => st === 'done')
      ? 'success'
      : 'attention'
  const bannerText = {
    success: { title: banner.connected.title, body: banner.connected.body(domain.hostname) },
    attention: !isCustom || dnsState === 'done' ? banner.securing : banner.pending,
    danger: banner.failed,
  }[tone]
  const lastChecked = domain.lastCheckedAt
    ? copy.verification.checked(formatDateTime(domain.lastCheckedAt))
    : copy.verification.never
  const dnsTitle = {
    done: copy.checks.dnsDone,
    waiting: copy.checks.dnsPending,
    failed: copy.checks.dnsFailed,
  }[dnsState]
  const sslTitle = {
    done: copy.checks.sslDone,
    waiting: copy.checks.sslPending,
    failed: copy.checks.sslFailed,
  }[sslState]

  return (
    <SettingsCard bodyClassName="flex flex-col gap-2">
      <DomainStatusBanner tone={tone} title={bannerText.title} body={bannerText.body} />
      <div className="-mx-4 -mb-2 flex flex-col divide-y">
        {isCustom ? (
          <DomainCheckRow state={dnsState} title={dnsTitle} defaultOpen={dnsState !== 'done'}>
            <DnsRecordsTable records={domain.records} />
          </DomainCheckRow>
        ) : null}
        {isCustom ? (
          <DomainCheckRow
            state={liveState}
            title={liveState === 'done' ? copy.checks.liveDone : copy.checks.livePending}
            caption={lastChecked}
            defaultOpen={liveState !== 'done'}
          >
            <p
              className={`text-body ${liveState === 'failed' ? 'text-destructive' : 'text-muted-foreground'}`}
            >
              {domain.heldElsewhere ? edge.held : connectionText}
            </p>
            {canManage ? (
              <div>
                <Button
                  loading={checking}
                  variant="outline"
                  size="sm"
                  disabled={checking}
                  onClick={onVerify}
                >
                  <RefreshCw aria-hidden="true" />
                  {copy.verification.verify}
                </Button>
              </div>
            ) : null}
          </DomainCheckRow>
        ) : null}
        <DomainCheckRow state={sslState} title={sslTitle} defaultOpen={sslState === 'failed'}>
          <DomainSslSection domain={domain} canManage={canManage} onChange={onChange} />
        </DomainCheckRow>
      </div>
    </SettingsCard>
  )
}
