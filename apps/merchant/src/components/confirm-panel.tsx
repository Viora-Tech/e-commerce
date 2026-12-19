import type { ReactNode } from 'react'
import { Text, View } from 'react-native'
import { commonCopy } from '@/data/common'
import { commonHi } from '@/data/hi/common'
import { useCopy } from '@/lib/copy'
import PillButton from './pill-button'

export type ConfirmPanelProps = {
  title: string
  /** What will happen, in plain words. */
  body?: string
  children?: ReactNode
  confirmLabel: string
  /** The way out; "Cancel" unless that word is the action itself (Keep shipment). */
  cancelLabel?: string
  /** It cannot be undone: the confirm button is red. */
  danger?: boolean
  /** Something still has to be picked first. */
  disabled?: boolean
  /** The server has not answered yet: both buttons wait. */
  busy?: boolean
  /** Why the last try failed, shown above the buttons. */
  error?: string | null
  onConfirm: () => void
  onClose: () => void
}

/** Inside a bottom sheet: what a tap will do, why the last try failed, and the two buttons. */
export default function ConfirmPanel({
  title,
  body,
  children,
  confirmLabel,
  cancelLabel,
  danger = false,
  disabled = false,
  busy = false,
  error,
  onConfirm,
  onClose,
}: ConfirmPanelProps) {
  // Hooks
  const copy = useCopy(commonCopy, commonHi)

  return (
    <>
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
          disabled={disabled}
          haptic
          onPress={onConfirm}
        />
        <PillButton
          label={cancelLabel ?? copy.cancel}
          tone="light"
          disabled={busy}
          onPress={onClose}
        />
      </View>
    </>
  )
}
