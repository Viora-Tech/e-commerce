'use client'

import { Checkbox } from '@commerce/ui/shadcn/checkbox'
import { socialContent } from '@/data/social'
import { socialSetupContent } from '@/data/social-setup'
import { useCopy } from '@/hooks/use-copy'
import NetworkMark from './network-mark'
import { PUBLISHING_NETWORKS, type SocialAccount, type SocialNetwork } from './social-types'

type NetworkChecksProps = {
  idPrefix: string
  value: SocialNetwork[]
  accounts: SocialAccount[]
  onChange: (networks: SocialNetwork[]) => void
}

/** A tick per network that publishes today, saying "Not connected" where no account is. */
export default function NetworkChecks({ idPrefix, value, accounts, onChange }: NetworkChecksProps) {
  // Hooks
  const copy = useCopy(socialContent)
  const setup = useCopy(socialSetupContent)

  // Event handlers
  const handleToggle = (n: SocialNetwork, on: boolean) =>
    onChange(on ? [...value, n] : value.filter((v) => v !== n))

  // Render logic
  return (
    <div className="flex flex-wrap gap-4">
      {PUBLISHING_NETWORKS.map((n) => {
        const id = `${idPrefix}-${n}`
        const connected = accounts.some((a) => a.network === n && a.status === 'connected')
        return (
          <label key={n} htmlFor={id} className="flex items-center gap-2 text-body text-foreground">
            <Checkbox
              id={id}
              checked={value.includes(n)}
              onCheckedChange={(on) => handleToggle(n, on === true)}
            />
            <NetworkMark network={n} />
            {copy.networks[n]}
            {connected ? null : (
              <span className="text-caption text-muted-foreground">
                ({setup.automations.noAccountsFor})
              </span>
            )}
          </label>
        )
      })}
    </div>
  )
}
