import { useState } from 'react'
import { Alert } from 'react-native'
import { productsHi } from '@/data/hi/products'
import { productsCopy } from '@/data/products'
import { useDeleteProduct } from '@/hooks/use-products'
import { isQueued } from '@/lib/api-error'
import { errorMessage } from '@/lib/auth-api'
import { fill, useCopy } from '@/lib/copy'
import ConfirmSheet from './confirm-sheet'

export type DeleteOutcome = 'deleted' | 'archived'

type ProductDeleteSheetProps = {
  product: { id: string; title: string }
  open: boolean
  onClose: () => void
  /** The server's answer: gone, or archived because it has orders. */
  onDone: (outcome: DeleteOutcome) => void
}

/** "Delete {name}?": says it cannot be undone and that an ordered product is archived instead. */
export default function ProductDeleteSheet({
  product,
  open,
  onClose,
  onDone,
}: ProductDeleteSheetProps) {
  // Hooks
  const copy = useCopy(productsCopy, productsHi)
  const remove = useDeleteProduct()
  const [error, setError] = useState<string | null>(null)

  // Helpers
  const close = () => {
    setError(null)
    onClose()
  }

  // Event handlers
  const handleConfirm = async () => {
    if (remove.isPending) return
    setError(null)
    try {
      const { outcome } = await remove.mutateAsync(product.id)
      close()
      onDone(outcome)
    } catch (err) {
      if (isQueued(err)) {
        close()
        Alert.alert(product.title, copy.sentForApproval)
        return
      }
      setError(errorMessage(err) ?? copy.noAnswer)
    }
  }

  // Render logic
  const words = copy.remove

  return (
    <ConfirmSheet
      open={open}
      title={fill(words.title, { name: product.title })}
      body={words.body}
      confirmLabel={words.confirm}
      danger
      busy={remove.isPending}
      error={error}
      onConfirm={handleConfirm}
      onClose={close}
    />
  )
}
