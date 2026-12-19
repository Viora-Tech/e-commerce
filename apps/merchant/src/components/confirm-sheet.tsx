import type { ReactNode } from 'react'
import { Modal, Pressable, Text, View } from 'react-native'
import Animated, { SlideInDown } from 'react-native-reanimated'
import { commonCopy } from '@/data/common'
import { commonHi } from '@/data/hi/common'
import { useCopy } from '@/lib/copy'
import { EASE_OUT } from '@/lib/motion'
import PillButton from './pill-button'

type ConfirmSheetProps = {
  open: boolean
  title: string
  /** What will happen, in plain words. */
  body?: string
  children?: ReactNode
  confirmLabel: string
  /** The way out; "Cancel" unless that word is the action itself (Keep shipment). */
  cancelLabel?: string
  /** It cannot be undone: the confirm button is red. */
  danger?: boolean
  /** The server has not answered yet: both buttons wait and the sheet cannot be closed. */
  busy?: boolean
  /** Why the last try failed, shown above the buttons. */
  error?: string | null
  onConfirm: () => void
  onClose: () => void
}

/** As `--duration-drawer` on the web; the dimming behind it fades on its own. */
const RISE = SlideInDown.duration(300).easing(EASE_OUT)

/**
 * A sheet from the bottom that says exactly what a tap will do before anything is sent: stock,
 * money, what shoppers see. It stays open while busy, so a second tap cannot send it twice.
 */
export default function ConfirmSheet({
  open,
  title,
  body,
  children,
  confirmLabel,
  cancelLabel,
  danger = false,
  busy = false,
  error,
  onConfirm,
  onClose,
}: ConfirmSheetProps) {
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
            <View className="gap-1.5 px-1">
              <Text
                accessibilityRole="header"
                className="font-body-semibold text-page tracking-name text-ink"
              >
                {title}
              </Text>
              {body ? <Text className="font-body text-body text-muted">{body}</Text> : null}
            </View>
            {children}
            {error ? (
              <Text accessibilityRole="alert" className="px-1 font-body-medium text-body text-bad">
                {error}
              </Text>
            ) : null}
            <View className="gap-2">
              <PillButton
                label={confirmLabel}
                tone={danger ? 'danger' : 'accent'}
                busy={busy}
                haptic
                onPress={onConfirm}
              />
              <PillButton
                label={cancelLabel ?? copy.cancel}
                tone="light"
                disabled={busy}
                onPress={handleClose}
              />
            </View>
          </View>
        </Animated.View>
      </View>
    </Modal>
  )
}
