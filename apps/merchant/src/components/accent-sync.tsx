import { useAccentSync } from '@/hooks/use-accent-sync'

/** Follows the member's accent colour while signed in; draws nothing. */
export default function AccentSync() {
  // Hooks
  useAccentSync()

  return null
}
