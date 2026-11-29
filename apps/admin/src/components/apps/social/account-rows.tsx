'use client'

import { Button } from '@commerce/ui/shadcn/button'
import { useState } from 'react'
import { toast } from 'sonner'
import ConfirmDialog from '@/components/layout/confirm-dialog'
import StatusChip from '@/components/layout/status-chip'
import { socialSetupContent } from '@/data/social-setup'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import NetworkMark from './network-mark'
import type { SocialAccount } from './social-types'

type AccountRowsProps = {
  accounts: SocialAccount[]
  /** An account was disconnected: the page reads again. */
  onChanged: () => void
}

/** Connected accounts of one card: name, state, what went wrong, and Disconnect (confirmed). */
export default function AccountRows({ accounts, onChanged }: AccountRowsProps) {
  // Hooks
  const { accounts: copy, failed } = useCopy(socialSetupContent)
  const [removing, setRemoving] = useState<SocialAccount | null>(null)

  // Event handlers
  const handleDisconnect = async () => {
    if (!removing) return
    try {
      await api.social.disconnect({ id: removing.id })
      toast.success(copy.disconnected)
      onChanged()
    } catch (err) {
      toast.error(errorText(err, failed))
      throw err
    }
  }

  // Early returns
  if (!accounts.length) return null

  // Render logic
  return (
    <ul className="flex flex-col divide-y divide-border rounded-md border border-border">
      {accounts.map((a) => (
        <li key={a.id} className="flex flex-wrap items-center gap-3 px-3 py-2.5">
          <NetworkMark network={a.network} size={20} />
          <div className="flex min-w-0 flex-1 flex-col">
            <span className="truncate text-body font-medium text-foreground">
              {a.username ? `@${a.username}` : a.name}
            </span>
            {a.statusMessage && a.status !== 'connected' ? (
              <span className="text-caption text-danger">{a.statusMessage}</span>
            ) : a.username && a.name ? (
              <span className="truncate text-caption text-muted-foreground">{a.name}</span>
            ) : null}
          </div>
          <StatusChip tone={a.status === 'connected' ? 'success' : 'danger'}>
            {a.status === 'connected'
              ? copy.connected
              : a.status === 'needs_reconnect'
                ? copy.needsReconnect
                : copy.error}
          </StatusChip>
          <Button size="sm" variant="ghost" onClick={() => setRemoving(a)}>
            {copy.disconnect}
          </Button>
        </li>
      ))}
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(open) => (open ? null : setRemoving(null))}
        title={copy.disconnectTitle(removing ? (removing.username ?? removing.name) : '')}
        body={copy.disconnectBody}
        confirmLabel={copy.disconnect}
        tone="destructive"
        onConfirm={handleDisconnect}
      />
    </ul>
  )
}
