import { Ellipsis, type LucideIcon } from 'lucide-react-native'
import { useRef, useState } from 'react'
import { Text } from 'react-native'
import { commonCopy } from '@/data/common'
import { commonHi } from '@/data/hi/common'
import { useCopy } from '@/lib/copy'
import { afterSheetGone } from '@/lib/motion'
import BottomSheet from './bottom-sheet'
import IconButton from './icon-button'
import MenuItem from './menu-item'
import PillButton from './pill-button'
import TrayCard from './tray-card'

export type HeaderMenuItem = {
  key: string
  icon: LucideIcon
  label: string
  /** It deletes or stops something: shown in red. */
  red?: boolean
  onPress: () => void
}

type HeaderMenuProps = { title: string; items: HeaderMenuItem[] }

/** The "…" button of a page header with its sheet of choices; nothing when there are none. */
export default function HeaderMenu({ title, items }: HeaderMenuProps) {
  // Hooks
  const copy = useCopy(commonCopy, commonHi)
  const [open, setOpen] = useState(false)
  const next = useRef<(() => void) | null>(null)

  // Event handlers
  /** Once: the sheet says it is gone, or the wait is over, whichever comes first. */
  const runNext = () => {
    const run = next.current
    next.current = null
    run?.()
  }
  const handlePick = (onPress: () => void) => () => {
    next.current = onPress
    setOpen(false)
    afterSheetGone(runNext)
  }

  // Early returns
  if (items.length === 0) return null

  return (
    <>
      <IconButton icon={Ellipsis} label={copy.more} onPress={() => setOpen(true)} />
      <BottomSheet open={open} onClose={() => setOpen(false)} onGone={runNext}>
        <Text
          accessibilityRole="header"
          numberOfLines={2}
          className="px-1 font-body-semibold text-page tracking-name text-ink"
        >
          {title}
        </Text>
        <TrayCard inset="list">
          {items.map((i) => (
            <MenuItem
              key={i.key}
              icon={i.icon}
              label={i.label}
              red={i.red}
              onPress={handlePick(i.onPress)}
            />
          ))}
        </TrayCard>
        <PillButton label={copy.close} tone="light" onPress={() => setOpen(false)} />
      </BottomSheet>
    </>
  )
}
