import { Modal } from 'react-native'
import { useReducedMotion } from 'react-native-reanimated'
import type { DraftItem } from '@/lib/draft-form'
import ScanItemView from './scan-item-view'

type ScanItemSheetProps = {
  open: boolean
  items: DraftItem[]
  onAdd: (item: DraftItem) => void
  onClose: () => void
}

/** The scanner over the New order page, so what is on the page stays as it is underneath. */
export default function ScanItemSheet({ open, items, onAdd, onClose }: ScanItemSheetProps) {
  // Hooks
  const reduced = useReducedMotion()

  return (
    <Modal
      visible={open}
      statusBarTranslucent
      animationType={reduced ? 'fade' : 'slide'}
      onRequestClose={onClose}
    >
      <ScanItemView items={items} onAdd={onAdd} onClose={onClose} />
    </Modal>
  )
}
