'use client'

import {
  ArrowLeftRight,
  Copy,
  Eye,
  FieldText,
  type LucideIcon,
  Pencil,
  Trash2,
} from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@commerce/ui/shadcn/tooltip'
import { cartUpsellCartsContent } from '@/data/cart-upsell-carts'
import { useCopy } from '@/hooks/use-copy'
import type { CartRow } from './carts-table'

export type CartAction =
  | 'edit'
  | 'preview'
  | 'duplicate'
  | 'rename'
  | 'test'
  | 'activate'
  | 'deactivate'
  | 'delete'

type CartRowActionsProps = {
  row: CartRow
  kind: 'live' | 'draft'
  canTest: boolean
  busy: boolean
  onAction: (action: CartAction) => void
}

type IconAction = {
  id: CartAction
  icon: LucideIcon
}

const ICONS: IconAction[] = [
  { id: 'edit', icon: Pencil },
  { id: 'preview', icon: Eye },
  { id: 'duplicate', icon: Copy },
  { id: 'rename', icon: FieldText },
]

/**
 * A cart row's actions in Upcart's order: icon buttons (edit, preview on the store, duplicate,
 * rename, and on drafts test against the live cart), a divider, then the main button (Make live
 * on drafts, Take off store or End test on live carts) and, on drafts, a red delete.
 */
export default function CartRowActions({
  row,
  kind,
  canTest,
  busy,
  onAction,
}: CartRowActionsProps) {
  // Hooks
  const { actions: copy } = useCopy(cartUpsellCartsContent)

  // Render logic
  const icons = kind === 'draft' ? [...ICONS, { id: 'test' as const, icon: ArrowLeftRight }] : ICONS
  return (
    <div className="flex items-center justify-end gap-1.5">
      {icons.map((a) => {
        const Icon = a.icon
        const off = busy || (a.id === 'test' && !canTest)
        return (
          <Tooltip key={a.id}>
            <TooltipTrigger
              render={
                <Button
                  variant="outline"
                  size="icon-sm"
                  aria-label={copy[a.id]}
                  disabled={off}
                  onClick={() => onAction(a.id)}
                />
              }
            >
              <Icon aria-hidden className="size-4" />
            </TooltipTrigger>
            <TooltipContent side="top">{copy[a.id]}</TooltipContent>
          </Tooltip>
        )
      })}
      <span aria-hidden className="mx-1 h-5 w-px bg-line" />
      {kind === 'draft' ? (
        <>
          <Button variant="outline" size="sm" disabled={busy} onClick={() => onAction('activate')}>
            {copy.activate}
          </Button>
          <Button
            variant="outline"
            size="icon-sm"
            aria-label={copy.delete}
            disabled={busy}
            className="text-danger hover:text-danger"
            onClick={() => onAction('delete')}
          >
            <Trash2 aria-hidden className="size-4" />
          </Button>
        </>
      ) : (
        <Button variant="outline" size="sm" disabled={busy} onClick={() => onAction('deactivate')}>
          {row.role === 'b' ? copy.endTest : copy.deactivate}
        </Button>
      )}
    </div>
  )
}
