import { useNewOrders } from '@/hooks/use-new-orders'
import { useOrderAlerts } from '@/hooks/use-order-alerts'
import OrderBanner from './order-banner'

/** New-order alerts for the signed-in phone: the push, the app's own check, and the banner. */
export default function OrderAlerts() {
  // Hooks
  useOrderAlerts()
  useNewOrders()

  return <OrderBanner />
}
