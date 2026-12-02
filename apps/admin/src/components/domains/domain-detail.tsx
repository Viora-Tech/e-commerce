'use client'

import type { DomainView } from '@commerce/core'
import { permissions } from '@commerce/core/permissions'
import { ExternalLink, Trash2 } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { useRouter } from 'next/navigation'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import ActionMenu from '@/components/layout/action-menu'
import ConfirmDialog from '@/components/layout/confirm-dialog'
import PageHeader from '@/components/layout/page-header'
import { domainEdgeContent, domainStatusCardContent, domainsContent } from '@/data/domains'
import { useCopy } from '@/hooks/use-copy'
import { usePermissions } from '@/hooks/use-permissions'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import { formatDate } from '@/lib/format-date'
import { routes } from '@/lib/routes'
import DomainChecksCard from './domain-checks-card'
import DomainStatusBadge from './domain-status-badge'
import DomainTargetCard from './domain-target-card'
import DomainTypeDialog, { type DomainType } from './domain-type-dialog'

/** How often the page re-checks a domain that is still settling. */
const POLL_MS = 10_000

type DomainDetailProps = {
  initial: DomainView
  primaryHostname: string | null
}

const settling = (d: DomainView) =>
  (d.kind === 'custom' && d.status === 'pending') ||
  (d.status === 'active' && (d.sslStatus === 'pending' || d.sslStatus === 'issuing'))

/** A live row Cloudflare has not confirmed: it still answers, but it is not connected yet. */
const edgeUnconfirmed = (d: DomainView) =>
  d.status === 'active' && d.edgeRecords !== null && d.sslStatus !== 'active'

/**
 * One domain, as Shopify's page: title with its status badge, "Managed by · Added on", the status
 * card (banner + DNS, live, certificate checks), then target and type.
 */
export default function DomainDetail({ initial, primaryHostname }: DomainDetailProps) {
  // Hooks
  const copy = useCopy(domainsContent.detail)
  const domainsCopy = useCopy(domainsContent)
  const { hasPermission } = usePermissions()
  const edge = useCopy(domainEdgeContent)
  const status = useCopy(domainStatusCardContent)
  const router = useRouter()
  const [domain, setDomain] = useState(initial)
  const [checking, setChecking] = useState(false)
  const [saving, setSaving] = useState(false)
  const [confirmRemove, setConfirmRemove] = useState(false)
  const [typeOpen, setTypeOpen] = useState(false)

  // Poll while DNS or the certificate is still settling, only while the tab is visible.
  useEffect(() => {
    if (!hasPermission(permissions.SETTINGS_MANAGE) || !settling(domain)) return
    const timer = setInterval(() => {
      if (document.visibilityState !== 'visible') return
      api.domains
        .verify({ id: domain.id })
        .then(setDomain)
        .catch(() => {})
    }, POLL_MS)
    return () => clearInterval(timer)
  }, [hasPermission, domain])

  // Helpers
  const connectionText = (d: DomainView): string => {
    if (d.heldElsewhere) return edge.held
    if (edgeUnconfirmed(d)) return d.error ?? edge.settling
    if (d.status === 'active') return copy.verification.connected
    if (d.status === 'failed') return d.error ?? copy.verification.failed
    return copy.verification.pending
  }

  const run = async (fn: () => Promise<void>) => {
    setSaving(true)
    try {
      await fn()
    } catch (err) {
      toast.error(errorText(err, domainsCopy.errors.action))
    } finally {
      setSaving(false)
    }
  }

  // Event handlers
  const handleVerify = async () => {
    setChecking(true)
    try {
      const next = await api.domains.verify({ id: domain.id })
      setDomain(next)
      if (next.heldElsewhere) toast.error(edge.held)
      else if (edgeUnconfirmed(next)) toast.info(connectionText(next))
      else if (next.status === 'active') toast.success(copy.verification.verified)
      else if (next.status === 'pending') toast.info(copy.verification.stillPending)
      else toast.error(next.error ?? copy.verification.failed)
    } catch (err) {
      toast.error(errorText(err, domainsCopy.errors.action))
    } finally {
      setChecking(false)
    }
  }

  // Same calls as before: "Primary" is setPrimary, "Redirecting"/"Alias" is setRedirect.
  const handleType = (type: DomainType) =>
    run(async () => {
      if (type === 'primary') {
        setDomain(await api.domains.setPrimary({ id: domain.id }))
        toast.success(copy.madePrimary(domain.hostname))
      } else {
        setDomain(
          await api.domains.setRedirect({ id: domain.id, redirectToPrimary: type === 'redirect' }),
        )
        toast.success(copy.traffic.saved)
      }
      setTypeOpen(false)
      router.refresh()
    })

  const handleRemove = () =>
    run(async () => {
      setConfirmRemove(false)
      await api.domains.remove({ id: domain.id })
      toast.success(copy.removed(domain.hostname))
      router.push(routes.settings.domains())
      router.refresh()
    })

  // Render logic
  const canManage = hasPermission(permissions.SETTINGS_MANAGE)
  const isCustom = domain.kind === 'custom'
  const canBePrimary = domain.status === 'active' && domain.sslStatus === 'active'
  const removeNote = !isCustom ? copy.platformNote : domain.isPrimary ? copy.primaryNote : null
  const visitUrl = domain.status === 'active' ? `https://${domain.hostname}` : null
  // Shopify: "Managed by <provider> · Added on <date>". We only know the manager of our own
  // platform domains; a custom domain's registrar is unknown, so it shows the date alone.
  const meta = isCustom
    ? copy.addedOn(formatDate(domain.createdAt))
    : status.managedBy(status.platform)
  // Shopify shows no status card on its own healthy platform domain, only target and type.
  const showChecks = isCustom || domain.status !== 'active' || domain.sslStatus !== 'active'

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title={domain.hostname}
        subtitle={meta}
        back={{ label: copy.back, href: routes.settings.domains() }}
        badges={<DomainStatusBadge domain={domain} variant="pill" />}
        actions={
          <>
            {visitUrl ? (
              <Button
                variant="outline"
                nativeButton={false}
                render={<a href={visitUrl} target="_blank" rel="noreferrer" />}
              >
                <ExternalLink aria-hidden="true" />
                {copy.view}
              </Button>
            ) : null}
            {canManage && isCustom ? (
              <ActionMenu
                trigger="button"
                label={copy.settingsMenu}
                items={[
                  {
                    label: copy.remove,
                    icon: Trash2,
                    destructive: true,
                    disabled: removeNote !== null || saving,
                    description: removeNote,
                    onSelect: () => setConfirmRemove(true),
                  },
                ]}
              />
            ) : null}
          </>
        }
      />

      {showChecks ? (
        <DomainChecksCard
          domain={domain}
          canManage={canManage}
          checking={checking}
          onVerify={handleVerify}
          onChange={setDomain}
          connectionText={connectionText(domain)}
          unconfirmed={edgeUnconfirmed(domain)}
        />
      ) : null}

      <DomainTargetCard
        domain={domain}
        canChange={canManage && !domain.isPrimary && !domain.redirectOnly}
        onChange={() => setTypeOpen(true)}
      />

      <DomainTypeDialog
        open={typeOpen}
        onOpenChange={setTypeOpen}
        domain={domain}
        primaryHostname={primaryHostname}
        canBePrimary={canBePrimary}
        saving={saving}
        onSave={handleType}
      />
      <ConfirmDialog
        tone="destructive"
        open={confirmRemove}
        onOpenChange={setConfirmRemove}
        title={copy.removeTitle(domain.hostname)}
        body={copy.removeBody}
        confirmLabel={copy.removeConfirm}
        cancelLabel={copy.removeCancel}
        onConfirm={handleRemove}
      />
    </div>
  )
}
