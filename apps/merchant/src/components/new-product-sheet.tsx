import { useRouter } from 'expo-router'
import { useState } from 'react'
import { Text, View } from 'react-native'
import { productsHi } from '@/data/hi/products'
import { productsCopy } from '@/data/products'
import { useOnce } from '@/hooks/use-once'
import { refreshProducts } from '@/hooks/use-products'
import { api } from '@/lib/api'
import { isQueued, isUnsure } from '@/lib/api-error'
import { errorMessage } from '@/lib/auth-api'
import { useCopy } from '@/lib/copy'
import { afterSheet, tapHaptic } from '@/lib/motion'
import { newProduct, TITLE_MAX } from '@/lib/new-product'
import BottomSheet from './bottom-sheet'
import ConfirmPanel from './confirm-panel'
import PriceInput from './price-input'
import TextField from './text-field'
import TrayCard from './tray-card'

type NewProductSheetProps = { open: boolean; onClose: () => void }

/** Add product (the "+" of Figma V2 Products): a name and a price make a draft, then it opens. */
export default function NewProductSheet({ open, onClose }: NewProductSheetProps) {
  // Hooks
  const all = useCopy(productsCopy, productsHi)
  const router = useRouter()
  const { busy, run } = useOnce()
  const [title, setTitle] = useState('')
  const [price, setPrice] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [stuck, setStuck] = useState(false)

  // Event handlers
  const handleClose = () => {
    setTitle('')
    setPrice('')
    setError(null)
    setStuck(false)
    onClose()
  }
  const handleMake = () =>
    run(async () => {
      const made = newProduct(title, price)
      if ('problem' in made) {
        setError(copy.problems[made.problem])
        return
      }
      setError(null)
      try {
        const product = await api.products.save(made.input)
        tapHaptic()
        handleClose()
        if (product) {
          afterSheet(() => router.push({ pathname: '/product/[id]', params: { id: product.id } }))
        }
      } catch (err) {
        const queued = isQueued(err)
        const unsure = !queued && isUnsure(err)
        // Sending it again could make the same product twice.
        setStuck(queued || unsure)
        setError(
          queued ? all.sentForApproval : unsure ? copy.unsure : (errorMessage(err) ?? all.noAnswer),
        )
      }
      await refreshProducts().catch(() => undefined)
    })

  // Render logic
  const { create: copy } = all

  return (
    <BottomSheet open={open} busy={busy} onClose={handleClose}>
      <ConfirmPanel
        title={copy.title}
        body={copy.body}
        confirmLabel={copy.confirm}
        busy={busy}
        disabled={stuck}
        error={error}
        onConfirm={handleMake}
        onClose={handleClose}
      >
        <TrayCard gapClass="gap-4">
          <TextField
            label={copy.name}
            value={title}
            placeholder={copy.namePlaceholder}
            maxLength={TITLE_MAX}
            returnKeyType="next"
            onChangeText={setTitle}
          />
          <View className="gap-2">
            <Text className="font-body-medium text-note text-ink">{copy.price}</Text>
            <PriceInput
              label={copy.price}
              text={price}
              placeholder="0"
              invalid={error === copy.problems.price}
              onChange={setPrice}
            />
          </View>
        </TrayCard>
      </ConfirmPanel>
    </BottomSheet>
  )
}
