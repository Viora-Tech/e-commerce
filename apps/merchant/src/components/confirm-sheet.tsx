import BottomSheet from './bottom-sheet'
import ConfirmPanel, { type ConfirmPanelProps } from './confirm-panel'

type ConfirmSheetProps = ConfirmPanelProps & { open: boolean }

/**
 * A sheet from the bottom that says exactly what a tap will do before anything is sent: stock,
 * money, what shoppers see. It stays open while busy, so a second tap cannot send it twice.
 */
export default function ConfirmSheet({ open, ...panel }: ConfirmSheetProps) {
  return (
    <BottomSheet open={open} busy={panel.busy ?? false} onClose={panel.onClose}>
      <ConfirmPanel {...panel} />
    </BottomSheet>
  )
}
