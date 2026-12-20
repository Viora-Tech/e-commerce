'use client'

import { permissions } from '@commerce/core/permissions'
import { useState } from 'react'
import { toast } from 'sonner'
import SwitchRow from '@/components/fields/switch-row'
import ConfirmDialog from '@/components/layout/confirm-dialog'
import DataCard from '@/components/layout/data-card'
import { contractSwitchContent } from '@/data/contracts'
import { useCopy } from '@/hooks/use-copy'
import { usePermissions } from '@/hooks/use-permissions'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'

type ContractsSwitchCardProps = { enabled: boolean }

/** Customers › Companies: whether this store writes contracts. Turning it off asks first. */
export default function ContractsSwitchCard({ enabled }: ContractsSwitchCardProps) {
  // Hooks
  const copy = useCopy(contractSwitchContent)
  const { hasPermission, loading } = usePermissions()
  const [on, setOn] = useState(enabled)
  const [asking, setAsking] = useState(false)
  const [saving, setSaving] = useState(false)

  // Event handlers
  const save = async (next: boolean) => {
    setSaving(true)
    try {
      await api.companyContracts.updateSettings({ enabled: next })
      setOn(next)
      toast.success(next ? copy.turnedOn : copy.turnedOff)
    } catch (err) {
      toast.error(errorText(err, copy.failed))
    } finally {
      setSaving(false)
    }
  }

  const handleChange = (next: boolean) => {
    if (next) void save(true)
    else setAsking(true)
  }

  // Render logic
  const allowed = hasPermission(permissions.SETTINGS_MANAGE)

  return (
    <DataCard className="h-auto">
      <SwitchRow
        id="contracts-enabled"
        weight="semibold"
        label={copy.label}
        description={on ? copy.on : copy.off}
        checked={on}
        onChange={handleChange}
        disabled={saving || !allowed}
      >
        {loading || allowed ? null : (
          <p className="text-caption text-muted-foreground">{copy.noAccess}</p>
        )}
      </SwitchRow>
      <ConfirmDialog
        tone="destructive"
        open={asking}
        onOpenChange={setAsking}
        title={copy.offTitle}
        body={copy.offBody}
        confirmLabel={copy.offConfirm}
        cancelLabel={copy.cancel}
        onConfirm={() => save(false)}
      />
    </DataCard>
  )
}
