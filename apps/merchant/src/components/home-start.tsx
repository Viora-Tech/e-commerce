import { useRouter } from 'expo-router'
import { Inbox, Percent, Plus, ScanBarcode, Tag } from 'lucide-react-native'
import { useState } from 'react'
import { Text } from 'react-native'
import { homeHi } from '@/data/hi/home'
import { homeCopy } from '@/data/home'
import { useCan } from '@/hooks/use-member'
import { useCopy } from '@/lib/copy'
import { afterSheet } from '@/lib/motion'
import BottomSheet from './bottom-sheet'
import IconButton from './icon-button'
import MenuRow from './menu-row'
import NewProductSheet from './new-product-sheet'
import OwnCodeSheet from './own-code-sheet'
import TrayCard from './tray-card'

type Sheet = 'menu' | 'product' | 'code'

/** The "+" on Home (Figma V2, idea 3): a new order, product or code, or stock coming in. */
export default function HomeStart() {
  // Hooks
  const { start: copy } = useCopy(homeCopy, homeHi)
  const router = useRouter()
  const can = useCan()
  // A new key per opening, so the code sheet always starts empty.
  const [sheet, setSheet] = useState<{ n: number; open: Sheet | null }>({ n: 0, open: null })

  // Event handlers
  const show = (open: Sheet) => setSheet((s) => ({ n: s.n + 1, open }))
  const handleClose = () => setSheet((s) => ({ ...s, open: null }))
  const handleGo = (run: () => void) => () => {
    handleClose()
    // One sheet at a time: the next page or sheet waits until this one is gone.
    afterSheet(run)
  }

  // Render logic
  const rows = [
    {
      key: 'order',
      may: can('drafts.write') && can('products.read'),
      icon: Inbox,
      onPress: handleGo(() => router.push('/new-order')),
    },
    {
      key: 'product',
      may: can('products.write'),
      icon: Tag,
      onPress: handleGo(() => show('product')),
    },
    {
      key: 'code',
      may: can('discounts.write'),
      icon: Percent,
      onPress: handleGo(() => show('code')),
    },
    {
      key: 'stock',
      may: can('inventory.read') && can('inventory.write'),
      icon: ScanBarcode,
      onPress: handleGo(() => router.push('/scan')),
    },
  ] as const
  const shown = rows.filter((r) => r.may)

  // Early returns
  if (shown.length === 0) return null

  return (
    <>
      <IconButton icon={Plus} label={copy.open} tone="strong" onPress={() => show('menu')} />
      <BottomSheet open={sheet.open === 'menu'} onClose={handleClose}>
        <Text
          accessibilityRole="header"
          className="px-1 font-body-semibold text-page tracking-name text-ink"
        >
          {copy.title}
        </Text>
        <TrayCard inset="list">
          {shown.map((r) => (
            <MenuRow key={r.key} icon={r.icon} label={copy[r.key]} onPress={r.onPress} />
          ))}
        </TrayCard>
      </BottomSheet>
      <NewProductSheet open={sheet.open === 'product'} onClose={handleClose} />
      <OwnCodeSheet key={`code-${sheet.n}`} open={sheet.open === 'code'} onClose={handleClose} />
    </>
  )
}
