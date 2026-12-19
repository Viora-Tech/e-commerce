import { useRouter } from 'expo-router'
import { Barcode } from 'lucide-react-native'
import { useState } from 'react'
import { Keyboard, View } from 'react-native'
import { productsHi } from '@/data/hi/products'
import { scanHi } from '@/data/hi/scan'
import { productsCopy } from '@/data/products'
import { scanCopy } from '@/data/scan'
import { useCopy } from '@/lib/copy'
import PillButton from './pill-button'
import TextField from './text-field'

type StockCodeEntryProps = {
  /** Looking the last code up. */
  busy: boolean
  /** One barcode or SKU, trimmed. */
  onCode: (code: string) => void
}

/** Add stock, step 1: the code on the label, typed (or sent by a handheld reader as keys). */
export default function StockCodeEntry({ busy, onCode }: StockCodeEntryProps) {
  // Hooks
  const { addPage: copy } = useCopy(productsCopy, productsHi)
  const scan = useCopy(scanCopy, scanHi)
  const router = useRouter()
  const [text, setText] = useState('')

  // Event handlers
  const handleFind = () => {
    const code = text.trim()
    if (code) onCode(code)
  }

  const handleScan = () => {
    Keyboard.dismiss()
    router.push('/scan')
  }

  return (
    <View className="gap-3">
      <TextField
        label={copy.field}
        icon={Barcode}
        value={text}
        onChangeText={setText}
        placeholder={copy.placeholder}
        returnKeyType="search"
        maxLength={100}
        autoFocus
        onSubmitEditing={handleFind}
      />
      <PillButton
        label={copy.find}
        tone="strong"
        busy={busy}
        disabled={text.trim() === ''}
        onPress={handleFind}
      />
      <PillButton label={scan.open} tone="light" onPress={handleScan} />
    </View>
  )
}
