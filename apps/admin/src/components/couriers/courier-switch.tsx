'use client'

import { TriangleAlert } from '@commerce/ui/icons'
import { Alert, AlertDescription } from '@commerce/ui/shadcn/alert'
import { Switch } from '@commerce/ui/shadcn/switch'
import ConfirmDialog from '@/components/layout/confirm-dialog'
import { courierSwitchContent } from '@/data/courier-switch'
import { useCopy } from '@/hooks/use-copy'
import { usePermissions } from '@/hooks/use-permissions'
import { type CourierState, useCourierActive } from './use-courier-active'

type CourierSwitchProps = {
  courier: CourierState
  onChanged: () => void
}

/**
 * One courier's Active/Off switch. Turning it off asks first and says plainly what it leaves
 * without a courier: the last one on, the only one for cash on delivery, rules and rates nothing
 * else can serve.
 */
export default function CourierSwitch({ courier, onChanged }: CourierSwitchProps) {
  // Hooks
  const copy = useCopy(courierSwitchContent)
  const { hasPermission } = usePermissions()
  const { asking, setAsking, busy, change, confirmOff } = useCourierActive(courier, onChanged)

  // Render logic
  const w = copy.warn
  const i = courier.impact
  const warnings = [
    i?.last ? w.last : null,
    // With no courier left at all, the rest only repeats it.
    i?.onlyCod && !i.last ? w.onlyCod : null,
    i?.rules.length && !i.last ? w.rules(i.rules.join(', ')) : null,
    i?.rates.length ? w.rates([...new Set(i.rates)].join(', ')) : null,
    i?.bookingRule && !i.last ? w.bookingRule : null,
  ].filter((x): x is string => x !== null)

  return (
    <>
      <Switch
        checked={courier.active}
        onCheckedChange={change}
        disabled={busy || !hasPermission('settings.manage')}
        aria-label={copy.switchLabel(courier.label)}
      />
      <ConfirmDialog
        tone="destructive"
        open={asking}
        onOpenChange={setAsking}
        title={copy.offTitle(courier.label)}
        body={copy.offBody(courier.label)}
        confirmLabel={copy.confirmOff}
        busy={busy}
        onConfirm={confirmOff}
      >
        {warnings.length > 0 ? (
          <div className="flex flex-col gap-2">
            {warnings.map((text) => (
              <Alert key={text} tone="warning">
                <TriangleAlert />
                <AlertDescription>{text}</AlertDescription>
              </Alert>
            ))}
          </div>
        ) : null}
      </ConfirmDialog>
    </>
  )
}
