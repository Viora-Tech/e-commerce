'use client'

import CartDrawerUpsells from './cart-drawer-upsells'
import { drawerStyleVars } from './cart-upsell-styles'
import type { DrawerData, DrawerLook, DrawerRefusal, DrawerTheme } from './cart-upsell-types'
import { sectionShown } from './drawer-rules'

type CartDrawerSideProps = {
  look: DrawerLook
  data: DrawerData | null
  pending: boolean
  onAdd: (variantId: string, source: 'upsell') => void
  theme?: DrawerTheme | null | undefined
  /** The last add the cart refused: its reason shows by the button pressed. */
  refused?: DrawerRefusal | null | undefined
}

/**
 * Upsells beside the drawer (Settings › Upsells › Beside the drawer): a column of cards next to
 * the panel on wide screens; phones keep them inside the drawer. Nothing without upsells.
 */
export default function CartDrawerSide({
  look,
  data,
  pending,
  onAdd,
  theme,
  refused,
}: CartDrawerSideProps) {
  // Early returns
  if (!data || data.upsells.length === 0) return null

  // Render logic
  const empty = data.lines.length === 0
  // The same rule as inside the drawer: Recommendations on an empty cart, else Upsells.
  if (!sectionShown(look, empty ? 'recommendations' : 'upsells')) return null

  return (
    <div
      className="cu-drawer flex max-h-full w-[18rem] flex-col overflow-y-auto rounded-(--cu-radius) bg-(--cu-bg) text-(--cu-ink) shadow-lg"
      style={drawerStyleVars(look, theme)}
    >
      <CartDrawerUpsells
        upsells={data.upsells}
        title={empty ? look.upsells.emptyTitle : look.upsells.title}
        look={look.upsells}
        pending={pending}
        onAdd={onAdd}
        options={!empty}
        gap={empty ? undefined : data.upsellGap}
        side
        refused={refused}
      />
    </div>
  )
}
