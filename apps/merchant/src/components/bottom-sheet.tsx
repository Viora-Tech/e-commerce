import type { ReactNode } from 'react'
import { KeyboardAvoidingView, Modal, Pressable, ScrollView, View } from 'react-native'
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
  /** iPhone only: the sheet is really off the screen. */
  onGone?: () => void
}

/** Lifts the panel above the keyboard; a panel taller than what is left scrolls. */
const STAGE = { flex: 1, justifyContent: 'flex-end' } as const
const SHRINK = { flexShrink: 1 } as const
const BODY = { flexGrow: 0, flexShrink: 1 } as const

/** As `--duration-drawer` on the web; the dimming behind it fades on its own. */
const RISE = SlideInDown.duration(300).easing(EASE_OUT)

/** The panel that rises from the bottom over a dimmed page (confirm, menus, pickup). */
export default function BottomSheet({
  open,
  busy = false,
  children,
  onClose,
  onGone,
}: BottomSheetProps) {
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
      onDismiss={onGone}
    >
      <KeyboardAvoidingView behavior="padding" style={STAGE}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={copy.cancel}
          onPress={handleClose}
          className="absolute inset-0 bg-scrim"
        />
        <Animated.View entering={RISE} style={SHRINK}>
          <View
            accessibilityViewIsModal
            style={SHRINK}
            className="gap-4 rounded-t-[2.125rem] bg-canvas pt-2.5"
          >
            <View className="h-[0.3125rem] w-10 self-center rounded-full bg-switch-off" />
            <ScrollView
              style={BODY}
              bounces={false}
              keyboardShouldPersistTaps="handled"
              contentContainerClassName="gap-4 px-4 pb-9"
            >
              {children}
            </ScrollView>
          </View>
        </Animated.View>
      </KeyboardAvoidingView>
    </Modal>
  )
}
