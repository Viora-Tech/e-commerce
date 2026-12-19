import { ScanBarcode } from 'lucide-react-native'
import { useState } from 'react'
import { View } from 'react-native'
import { serialsHi } from '@/data/hi/serials'
import { serialsCopy } from '@/data/serials'
import { useCopy } from '@/lib/copy'
import PillButton from './pill-button'
import TextField from './text-field'

type SerialEntryProps = {
  /** "Add" while filling a list, "Find" for a look-up. */
  label: string
  busy?: boolean
  onSerial: (serial: string) => void
}

/** A serial typed by hand, or sent as keys by a handheld reader, which ends with Enter. */
export default function SerialEntry({ label, busy = false, onSerial }: SerialEntryProps) {
  // Hooks
  const { scan: copy } = useCopy(serialsCopy, serialsHi)
  const [text, setText] = useState('')

  // Event handlers
  const handleSend = () => {
    const serial = text.trim()
    if (!serial || busy) return
    onSerial(serial)
    setText('')
  }

  return (
    <View className="gap-2.5">
      <TextField
        label={copy.field}
        icon={ScanBarcode}
        value={text}
        onChangeText={setText}
        placeholder={copy.placeholder}
        returnKeyType="done"
        maxLength={100}
        onSubmitEditing={handleSend}
      />
      <PillButton
        label={label}
        tone="strong"
        busy={busy}
        disabled={text.trim() === ''}
        onPress={handleSend}
      />
    </View>
  )
}
