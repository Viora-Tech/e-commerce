'use client'

import CourierRechargeButton from '@/components/apps/shared/courier-recharge-button'
import { rapidshypAppContent } from '@/data/rapidshyp'
import { useCopy } from '@/hooks/use-copy'

/** The RapidShyp app bar's one action, like Delhivery's: Recharge wallet on the RapidShyp panel. */
export default function RechargeButton() {
  // Hooks
  const { overview: copy } = useCopy(rapidshypAppContent)

  return <CourierRechargeButton url={copy.rechargeUrl} label={copy.rechargeWallet} />
}
