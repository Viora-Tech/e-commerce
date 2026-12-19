import { useState } from 'react'
import { Alert } from 'react-native'
import { productsHi } from '@/data/hi/products'
import { productsCopy } from '@/data/products'
import { useSetLive } from '@/hooks/use-products'
import { isQueued } from '@/lib/api-error'
import { errorMessage } from '@/lib/auth-api'
import { fill, useCopy } from '@/lib/copy'
import ConfirmSheet from './confirm-sheet'

export type LiveAsk = { id: string; title: string; live: boolean }

type ProductLiveSheetProps = {
  /** The last switch tapped; kept while the sheet closes so its words do not vanish. */
  ask: LiveAsk | null
  open: boolean
  onClose: () => void
}

/** "Put it on the store?" / "Take it off the store?": the switch moves only after the answer. */
export default function ProductLiveSheet({ ask, open, onClose }: ProductLiveSheetProps) {
  // Hooks
  const copy = useCopy(productsCopy, productsHi)
  const setLive = useSetLive()
  const [error, setError] = useState<string | null>(null)

  // Helpers
  const close = () => {
    setError(null)
    onClose()
  }

  // Event handlers
  const handleConfirm = async () => {
    if (!ask || setLive.isPending) return
    setError(null)
    try {
      await setLive.mutateAsync({ id: ask.id, live: ask.live })
      close()
    } catch (err) {
      if (isQueued(err)) {
        close()
        Alert.alert(ask.title, copy.sentForApproval)
        return
      }
      setError(errorMessage(err) ?? copy.noAnswer)
    }
  }

  // Render logic
  const words = copy.live
  const on = ask?.live ?? false

  return (
    <ConfirmSheet
      open={open}
      title={on ? words.onTitle : words.offTitle}
      body={fill(on ? words.onBody : words.offBody, { name: ask?.title ?? '' })}
      confirmLabel={on ? words.onConfirm : words.offConfirm}
      busy={setLive.isPending}
      error={error}
      onConfirm={handleConfirm}
      onClose={close}
    />
  )
}
