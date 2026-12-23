'use client'

import CourierRechargeButton from '@/components/apps/shared/courier-recharge-button'
import { delhiveryAppContent } from '@/data/delhivery'
import { useCopy } from '@/hooks/use-copy'

/** The Delhivery app bar's one action (Figma 928:11256): Recharge wallet on Delhivery One. */
export default function RechargeButton() {
  // Hooks
  const { overview: copy } = useCopy(delhiveryAppContent)

  return <CourierRechargeButton url={copy.rechargeUrl} label={copy.rechargeWallet} />
}
