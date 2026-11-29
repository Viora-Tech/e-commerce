'use client'

import { ChevronDown, XLogo } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import { Button } from '@commerce/ui/shadcn/button'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@commerce/ui/shadcn/collapsible'
import { Input } from '@commerce/ui/shadcn/input'
import { useState } from 'react'
import { toast } from 'sonner'
import DataCard from '@/components/layout/data-card'
import { socialSetupContent } from '@/data/social-setup'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import AccountRows from './account-rows'
import type { SocialAccount, SocialSettingsData } from './social-types'
import XKeysCard from './x-keys-card'

type XAccountCardProps = {
  settings: SocialSettingsData
  /** The store's X accounts (the free one, and later one connected with keys). */
  accounts: SocialAccount[]
  /** An account or the keys changed: the page reads again. */
  onChanged: () => void
}

/**
 * X (owner, 29 Nov 2026): free by default — add X (an optional handle) and at each post's time
 * we fill X's post box for the merchant to tap Post. Automatic posting with the store's own X
 * API keys (paid by X) sits in a collapsed section under it.
 */
export default function XAccountCard({ settings, accounts, onChanged }: XAccountCardProps) {
  // Hooks
  const setup = useCopy(socialSetupContent)
  const [handle, setHandle] = useState('')
  const [busy, setBusy] = useState(false)
  const [advanced, setAdvanced] = useState(false)

  // Event handlers
  const handleAdd = async () => {
    setBusy(true)
    try {
      await api.social.addXAssisted({ handle })
      setHandle('')
      toast.success(x.added)
      onChanged()
    } catch (err) {
      toast.error(errorText(err, setup.failed))
    } finally {
      setBusy(false)
    }
  }

  // Render logic
  const x = setup.accounts.x
  const added = accounts.length > 0

  return (
    <DataCard
      title={
        <span className="flex items-center gap-2">
          <XLogo size={18} />
          {x.title}
        </span>
      }
      subtitle={x.help}
    >
      <div className="flex flex-col gap-4">
        <p className="text-body text-muted-foreground">{x.freeBody}</p>
        {added ? (
          <AccountRows accounts={accounts} onChanged={onChanged} />
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <Input
              aria-label={x.handle}
              placeholder={x.handle}
              autoComplete="off"
              value={handle}
              onChange={(e) => setHandle(e.target.value)}
              className="max-w-[16rem]"
            />
            <Button onClick={handleAdd} disabled={busy}>
              <XLogo />
              {x.addFree}
            </Button>
          </div>
        )}
        <Collapsible open={advanced} onOpenChange={setAdvanced} className="flex flex-col gap-4">
          <CollapsibleTrigger className="inline-flex w-fit items-center gap-1 text-body text-link underline-offset-2 hover:underline">
            {x.advanced}
            <ChevronDown
              aria-hidden
              className={cn('size-3.5 transition-transform duration-200', advanced && 'rotate-180')}
            />
          </CollapsibleTrigger>
          <CollapsibleContent>
            <XKeysCard settings={settings} onChanged={onChanged} />
          </CollapsibleContent>
        </Collapsible>
      </div>
    </DataCard>
  )
}
