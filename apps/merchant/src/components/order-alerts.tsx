import { useOrderAlerts } from '@/hooks/use-order-alerts'

/** Turns on new-order alerts for the signed-in phone; draws nothing. */
export default function OrderAlerts() {
  // Hooks
  useOrderAlerts()

  return null
}
