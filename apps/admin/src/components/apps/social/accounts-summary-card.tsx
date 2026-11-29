'use client'

import { Button } from '@commerce/ui/shadcn/button'
import Link from 'next/link'
import DataCard from '@/components/layout/data-card'
import StatusChip from '@/components/layout/status-chip'
import { socialContent } from '@/data/social'
import { socialSetupContent } from '@/data/social-setup'
import { useCopy } from '@/hooks/use-copy'
import { routes } from '@/lib/routes'
import NetworkMark from './network-mark'
import type { SocialAccount } from './social-types'

type AccountsSummaryCardProps = {
  accounts: SocialAccount[]
}

/** Home's accounts card: each connected account with its network and state. */
export default function AccountsSummaryCard({ accounts }: AccountsSummaryCardProps) {
  // Hooks
  const copy = useCopy(socialContent)
  const setup = useCopy(socialSetupContent)

  // Render logic
  const h = copy.home

  return (
    <DataCard
      title={h.accountsTitle}
      count={accounts.length}
      footer={
        <Button
          size="sm"
          variant="outline"
          nativeButton={false}
          render={<Link href={routes.apps.page('social', 'accounts')} />}
        >
          {h.manageAccounts}
        </Button>
      }
    >
      {accounts.length === 0 ? (
        <p className="text-body text-muted-foreground">{h.accountsEmpty}</p>
      ) : (
        <ul className="flex flex-col gap-2.5">
          {accounts.map((a) => (
            <li key={a.id} className="flex items-center gap-2.5">
              <NetworkMark network={a.network} />
              <span className="min-w-0 flex-1 truncate text-body text-foreground">
                {a.username ? `@${a.username}` : a.name}
              </span>
              {a.status === 'connected' ? null : (
                <StatusChip tone="danger">{setup.accounts.needsReconnect}</StatusChip>
              )}
            </li>
          ))}
        </ul>
      )}
    </DataCard>
  )
}
