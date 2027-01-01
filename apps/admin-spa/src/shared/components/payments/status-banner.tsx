import { CircleAlert } from '@commerce/ui/icons'
import { Alert, AlertDescription, AlertTitle } from '@commerce/ui/shadcn/alert'
import { paymentsSetupContent } from '@/data/payments-setup'
import { useCopy } from '@/hooks/use-copy'

type StatusBannerProps = {
  canTakePayments: boolean
  canTakeOnline: boolean
}

/** The line at the top when the shop cannot take online payments: what's missing. */
export default function StatusBanner({ canTakePayments, canTakeOnline }: StatusBannerProps) {
  // Hooks
  const { status: copy } = useCopy(paymentsSetupContent)

  // Early returns
  // Shopify shows no "all good" banner: only what stops the shop from taking money.
  if (canTakeOnline) return null

  // Render logic
  const title = canTakePayments ? copy.readyOffline : copy.notReady
  const help = canTakePayments ? copy.offlineHelp : copy.notReadyHelp

  return (
    <Alert role="status" tone={canTakePayments ? 'neutral' : 'danger'} className="p-4">
      {canTakePayments ? null : <CircleAlert aria-hidden="true" weight="fill" className="size-5" />}
      <AlertTitle className="text-body font-semibold">{title}</AlertTitle>
      <AlertDescription className="text-body">{help}</AlertDescription>
    </Alert>
  )
}
