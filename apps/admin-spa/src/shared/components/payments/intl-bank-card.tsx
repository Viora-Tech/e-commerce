'use client'

import type { IntlBank, IntlBankAccount } from '@commerce/core/manual-rows'
import { Button } from '@commerce/ui/shadcn/button'
import { Switch } from '@commerce/ui/shadcn/switch'
import { useState } from 'react'
import { toast } from 'sonner'
import StatusChip from '@/components/layout/status-chip'
import SettingsCard from '@/components/settings/settings-card'
import { intlBankContent } from '@/data/intl-bank'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import IntlBankDialog from './intl-bank-dialog'

type IntlBankCardProps = {
  intlBank: IntlBank
  onReload: () => Promise<void>
}

/** The last four characters of an account number or IBAN, for the row. */
const lastFour = (n: string) => n.replace(/\s+/g, '').slice(-4)

/**
 * "Bank transfer abroad" (Markets): the store's own accounts in other currencies, one row per
 * currency with Edit and Remove, an Add button, and the switch that offers it to shoppers on a
 * market in one of those currencies. The merchant types every detail; nothing is filled in.
 */
export default function IntlBankCard({ intlBank, onReload }: IntlBankCardProps) {
  // Hooks
  const copy = useCopy(intlBankContent)
  const [editing, setEditing] = useState<IntlBankAccount | 'new' | null>(null)
  const [busy, setBusy] = useState(false)

  // Helpers
  const save = async (next: IntlBank) => {
    setBusy(true)
    try {
      await api.payments.saveIntlBank(next)
      toast.success(copy.saved)
      await onReload()
      return true
    } catch (err) {
      toast.error(errorText(err, copy.saveFailed))
      return false
    } finally {
      setBusy(false)
    }
  }

  // Event handlers
  const handleToggle = async (on: boolean) => {
    if (on && intlBank.accounts.length === 0) {
      setEditing('new')
      return
    }
    await save({ ...intlBank, on })
  }

  const handleRemove = async (currency: string) => {
    const accounts = intlBank.accounts.filter((a) => a.currency !== currency)
    await save({ on: intlBank.on && accounts.length > 0, accounts })
  }

  const handleSaveAccount = async (account: IntlBankAccount, previous: string | null) => {
    const others = intlBank.accounts.filter((a) => a.currency !== previous)
    // The first account turns the method on; later ones keep the switch where it was.
    const on = intlBank.accounts.length === 0 ? true : intlBank.on
    const saved = await save({ on, accounts: [...others, account] })
    if (saved) setEditing(null)
    return saved
  }

  const handleClose = (open: boolean) => {
    if (!open) setEditing(null)
  }

  // Render logic
  const on = intlBank.on && intlBank.accounts.length > 0
  const taken = intlBank.accounts.map((a) => a.currency)

  return (
    <SettingsCard
      id="payments-intl-bank"
      title={copy.heading}
      description={copy.help}
      bodyClassName="gap-0 divide-y divide-hairline"
      footer={
        <Button variant="outline" size="sm" onClick={() => setEditing('new')} disabled={busy}>
          {copy.add}
        </Button>
      }
    >
      <div className="flex flex-wrap items-center gap-3 py-3 first:pt-0 last:pb-0">
        <p className="min-w-0 flex-1 text-body font-semibold text-ink-strong">{copy.on}</p>
        <StatusChip tone={on ? 'success' : 'neutral'}>{on ? copy.active : copy.off}</StatusChip>
        <Switch aria-label={copy.on} checked={on} disabled={busy} onCheckedChange={handleToggle} />
      </div>
      {intlBank.accounts.length === 0 ? (
        <p className="py-3 text-caption text-muted-foreground last:pb-0">{copy.empty}</p>
      ) : (
        intlBank.accounts.map((a) => (
          <div
            key={a.currency}
            className="flex flex-wrap items-center gap-3 py-3 first:pt-0 last:pb-0"
          >
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <p className="text-body font-semibold text-ink-strong">{a.currency}</p>
              <p className="text-caption text-muted-foreground">
                {copy.accountLine(a.bankName, lastFour(a.accountNumber))}
              </p>
            </div>
            <Button
              variant="outline"
              size="sm"
              aria-label={copy.editLabel(a.currency)}
              onClick={() => setEditing(a)}
              disabled={busy}
            >
              {copy.edit}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              aria-label={copy.removeLabel(a.currency)}
              onClick={() => handleRemove(a.currency)}
              disabled={busy}
            >
              {copy.remove}
            </Button>
          </div>
        ))
      )}
      {editing ? (
        <IntlBankDialog
          account={editing === 'new' ? null : editing}
          taken={taken}
          saving={busy}
          open
          onOpenChange={handleClose}
          onSave={handleSaveAccount}
        />
      ) : null}
    </SettingsCard>
  )
}
