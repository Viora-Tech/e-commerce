import { alertsCopy } from '@/data/alerts'
import { alertsHi } from '@/data/hi/alerts'
import { useCopy } from '@/lib/copy'
import { usePushSettings } from './use-push-settings'

/** How order alerts are set, in a word, for a menu row: "Off", "On with sound". */
export function useAlertsMeta(): string | undefined {
  const copy = useCopy(alertsCopy, alertsHi)
  const push = usePushSettings()
  if (!push.data) return undefined
  if (!push.data.alertsOn) return copy.off
  return push.data.soundOn ? copy.onWithSound : copy.onSilent
}
