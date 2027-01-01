'use client'

import CourierRechargeButton from '@/components/apps/shared/courier-recharge-button'
import { shipwayAppContent } from '@/data/shipway'
import { useCopy } from '@/hooks/use-copy'

/** The Shipway app bar's one action, like Delhivery's: Recharge wallet on the Shipway panel. */
export default function RechargeButton() {
  // Hooks
  const { overview: copy } = useCopy(shipwayAppContent)

  return <CourierRechargeButton url={copy.rechargeUrl} label={copy.rechargeWallet} />
}
