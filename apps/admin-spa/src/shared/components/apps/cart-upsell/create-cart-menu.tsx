'use client'

import { DRAWER_LAYOUTS, type DrawerLayout } from '@commerce/core/cart-upsell'
import { ChevronDown, Plus } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@commerce/ui/shadcn/dropdown-menu'
import { cartUpsellCartsContent } from '@/data/cart-upsell-carts'
import { useCopy } from '@/hooks/use-copy'

type CreateCartMenuProps = {
  busy: boolean
  /** `null`: from scratch; a layout: from that template. */
  onCreate: (layout: DrawerLayout | null) => void
}

/** Upcart's "Create cart" menu: start from scratch, or from one of the layout templates. */
export default function CreateCartMenu({ busy, onCreate }: CreateCartMenuProps) {
  // Hooks
  const { create: copy } = useCopy(cartUpsellCartsContent)

  // Render logic
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant="outline" size="sm" disabled={busy} />}>
        <Plus aria-hidden />
        {copy.button}
        <ChevronDown aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuItem onClick={() => onCreate(null)}>
          <Plus aria-hidden />
          {copy.scratch}
        </DropdownMenuItem>
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>{copy.templates}</DropdownMenuSubTrigger>
          <DropdownMenuSubContent className="w-44">
            {DRAWER_LAYOUTS.map((l) => (
              <DropdownMenuItem key={l} onClick={() => onCreate(l)}>
                {copy.layouts[l]}
              </DropdownMenuItem>
            ))}
          </DropdownMenuSubContent>
        </DropdownMenuSub>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
