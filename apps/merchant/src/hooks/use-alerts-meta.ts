import { alertsCopy } from '@/data/alerts'
import { alertsHi } from '@/data/hi/alerts'
import { pushState, THIS_PHONE } from '@/lib/alert-state'
import { useCopy } from '@/lib/copy'
import { useKept } from './use-kept'
import { usePushSettings } from './use-push-settings'

/**
 * How order alerts are set, in a word, for a menu row: "Off", "On with sound". When the phone
 * blocks them, or this phone has no push address, it says that instead of "On".
 */
export function useAlertsMeta(): string | undefined {
  const copy = useCopy(alertsCopy, alertsHi)
  const push = usePushSettings()
  const phone = useKept(pushState, THIS_PHONE)
  if (!push.data) return undefined
  if (!push.data.alertsOn) return copy.off
  if (phone === 'denied') return copy.metaBlocked
  if (phone === 'failed' || phone === 'expoGo') return copy.metaOpenOnly
  return push.data.soundOn ? copy.onWithSound : copy.onSilent
}
