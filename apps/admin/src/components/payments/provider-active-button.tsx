'use client'

import { Button } from '@commerce/ui/shadcn/button'
import ConfirmDialog from '@/components/layout/confirm-dialog'
import { paymentModesContent } from '@/data/payment-modes'
import { useCopy } from '@/hooks/use-copy'
import { type GatewayApp, isModeGateway, type PaymentsSetup } from './types'
import { useGatewayActive } from './use-gateway-active'

type ProviderActiveButtonProps = {
  setup: PaymentsSetup
  gateway: GatewayApp
  onChanged: () => Promise<void>
}

/**
 * The foot of a provider's page, where Shopify keeps it: Activate (primary) or Deactivate
 * (asks first, keys stay saved). Only for gateways that can be switched off and on.
 */
export default function ProviderActiveButton({
  setup,
  gateway,
  onChanged,
}: ProviderActiveButtonProps) {
  // Hooks
  const { active: copy } = useCopy(paymentModesContent)
  const { asking, setAsking, busy, deactivate, activate, confirmOff } = useGatewayActive(
    gateway,
    onChanged,
  )

  // Early returns
  if (!isModeGateway(gateway.id)) return null

  // Render logic
  const online = setup.gateways.filter((g) => g.connected)
  const onlyOnline = online.length === 1 && online[0]?.id === gateway.id

  return (
    <div className="flex justify-end">
      {gateway.connected ? (
        <Button variant="outline" loading={busy} disabled={busy} onClick={deactivate}>
          {copy.deactivate(gateway.name)}
        </Button>
      ) : (
        <Button loading={busy} disabled={busy} onClick={activate}>
          {copy.activate(gateway.name)}
        </Button>
      )}
      <ConfirmDialog
        tone="destructive"
        open={asking}
        onOpenChange={setAsking}
        title={copy.offTitle}
        body={onlyOnline ? `${copy.offBody} ${copy.onlyOnline}` : copy.offBody}
        confirmLabel={copy.confirmOff}
        busy={busy}
        onConfirm={confirmOff}
      />
    </div>
  )
}
