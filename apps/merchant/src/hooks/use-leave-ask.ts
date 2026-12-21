import { usePreventRemove } from 'expo-router'
import { useState } from 'react'
import { Alert } from 'react-native'
import { newCodeHi } from '@/data/hi/new-code'
import { newCodeCopy } from '@/data/new-code'
import { fill, useCopy } from '@/lib/copy'
import { count } from '@/lib/format'
import type { NewCodeFlow } from './use-new-code'

/** Asks before the scanner closes with scans that are not saved, or a save that got no answer. */
export function useLeaveAsk(flow: NewCodeFlow) {
  const { leave: copy } = useCopy(newCodeCopy, newCodeHi)
  const [leaving, setLeaving] = useState(false)
  const n = flow.round.batch.scans.length

  usePreventRemove((n > 0 || flow.unsure || flow.busy) && !leaving, ({ repeat }) => {
    const body = n === 0 ? copy.unsure : n === 1 ? copy.scansOne : fill(copy.scans, { n: count(n) })
    Alert.alert(copy.title, body, [
      { text: copy.stay, style: 'cancel' },
      {
        text: copy.go,
        style: 'destructive',
        onPress: () => {
          setLeaving(true)
          repeat()
        },
      },
    ])
  })
}
