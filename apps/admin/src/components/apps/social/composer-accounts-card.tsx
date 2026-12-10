'use client'

import { Button } from '@commerce/ui/shadcn/button'
import { Checkbox } from '@commerce/ui/shadcn/checkbox'
import Link from '@/components/layout/link'
import StatusChip from '@/components/layout/status-chip'
import SettingsCard from '@/components/settings/settings-card'
import { socialContent } from '@/data/social'
import { socialComposeContent } from '@/data/social-compose'
import { useCopy } from '@/hooks/use-copy'
import { routes } from '@/lib/routes'
import { accountBlock, type ComposerDraft, type NetworkInfo } from './composer-state'
import NetworkMark from './network-mark'
import { COMPOSER_CARD, SOCIAL_NETWORK_ORDER, type SocialAccount } from './social-types'

type ComposerAccountsCardProps = {
  draft: ComposerDraft
  accounts: SocialAccount[]
  networks: NetworkInfo[]
  onChange: (patch: Partial<ComposerDraft>) => void
  /** Editing a saved post: its accounts stay as they are. */
  locked: boolean
}

/** "Where to post": a tick per connected account; networks that cannot take this post say why. */
export default function ComposerAccountsCard({
  draft,
  accounts,
  networks,
  onChange,
  locked,
}: ComposerAccountsCardProps) {
  // Hooks
  const copy = useCopy(socialContent)
  const { composer: c } = useCopy(socialComposeContent)

  // Event handlers
  const handleToggle = (id: string, on: boolean) =>
    onChange({
      accountIds: on ? [...draft.accountIds, id] : draft.accountIds.filter((a) => a !== id),
    })

  // Render logic
  const sorted = [...accounts].sort(
    (a, b) => SOCIAL_NETWORK_ORDER.indexOf(a.network) - SOCIAL_NETWORK_ORDER.indexOf(b.network),
  )
  const shown = locked ? sorted.filter((a) => draft.accountIds.includes(a.id)) : sorted

  return (
    <SettingsCard
      title={c.where}
      description={locked ? c.accountsLocked : c.whereHelp}
      className={COMPOSER_CARD}
      bodyClassName="gap-4"
    >
      {shown.length === 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span className="text-body text-muted-foreground">{c.noAccounts}</span>
          <Button
            size="sm"
            variant="outline"
            nativeButton={false}
            render={<Link href={routes.apps.page('social', 'accounts')} />}
          >
            {c.connectAccounts}
          </Button>
        </div>
      ) : (
        <ul className="flex flex-col gap-2">
          {shown.map((a) => {
            const block = accountBlock(a, draft, networks)
            const checked = draft.accountIds.includes(a.id)
            const id = `social-acc-${a.id}`
            return (
              <li
                key={a.id}
                className="flex items-center gap-3 rounded-md border border-border px-3 py-2.5"
              >
                <Checkbox
                  id={id}
                  checked={checked}
                  disabled={locked || (block !== null && !checked)}
                  onCheckedChange={(on) => handleToggle(a.id, on === true)}
                />
                <NetworkMark network={a.network} />
                <label htmlFor={id} className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-body text-foreground">
                    {a.username ? `@${a.username}` : a.name}
                  </span>
                  <span className="text-caption text-muted-foreground">
                    {a.network === 'x' ? c.xFree : copy.networks[a.network]}
                  </span>
                </label>
                {block ? <StatusChip tone="neutral">{c[block]}</StatusChip> : null}
              </li>
            )
          })}
        </ul>
      )}
    </SettingsCard>
  )
}
