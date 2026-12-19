import type { ReactNode } from 'react'
import { Modal, Pressable, View } from 'react-native'
import Animated, { SlideInDown } from 'react-native-reanimated'
import { commonCopy } from '@/data/common'
import { commonHi } from '@/data/hi/common'
import { useCopy } from '@/lib/copy'
import { EASE_OUT } from '@/lib/motion'

type BottomSheetProps = {
  open: boolean
  /** The server has not answered yet: neither the backdrop nor the back button closes it. */
  busy?: boolean
  children: ReactNode
  onClose: () => void
}

/** As `--duration-drawer` on the web; the dimming behind it fades on its own. */
const RISE = SlideInDown.duration(300).easing(EASE_OUT)

/** The panel that rises from the bottom over a dimmed page (confirm, menus, pickup). */
export default function BottomSheet({ open, busy = false, children, onClose }: BottomSheetProps) {
  // Hooks
  const copy = useCopy(commonCopy, commonHi)

  // Event handlers
  const handleClose = () => {
    if (!busy) onClose()
  }

  return (
    <Modal
      visible={open}
      transparent
      statusBarTranslucent
      animationType="fade"
      onRequestClose={handleClose}
    >
      <View className="flex-1 justify-end">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={copy.cancel}
          onPress={handleClose}
          className="absolute inset-0 bg-scrim"
        />
        <Animated.View entering={RISE}>
          <View
            accessibilityViewIsModal
            className="gap-4 rounded-t-[2.125rem] bg-canvas px-4 pb-9 pt-2.5"
          >
            <View className="h-[0.3125rem] w-10 self-center rounded-full bg-switch-off" />
            {children}
          </View>
        </Animated.View>
      </View>
    </Modal>
  )
}
