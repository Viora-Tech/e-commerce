'use client'

import { ArrowLeft, Pencil } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@commerce/ui/shadcn/select'
import { Switch } from '@commerce/ui/shadcn/switch'
import type { ReactNode } from 'react'
import { toast } from 'sonner'
import Link from '@/components/layout/link'
import { cartUpsellEditorContent } from '@/data/cart-upsell-editor'
import { useCopy } from '@/hooks/use-copy'
import { useLoad } from '@/hooks/use-load'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import { useRouter } from '@/lib/navigation'

type EditorBarProps = {
  /** The cart being edited, or null for the main cart before the list has one. */
  cartId: string | null
  name: string
  showItems: boolean
  onShowItems: (on: boolean) => void
  onRename: () => void
  /** Status chip, Save draft and Publish (`EditorActions`). */
  actions: ReactNode
}

const CARTS = '/apps/cart-upsell/carts'
const EDITOR = '/apps/cart-upsell/editor'

/**
 * Upcart's editor top bar: back to All carts, the cart switcher (every cart by name), rename,
 * then on the right Show items in cart, Preview in store and the status with Save and Publish.
 */
export default function EditorBar({
  cartId,
  name,
  showItems,
  onShowItems,
  onRename,
  actions,
}: EditorBarProps) {
  // Hooks
  const { bar: copy } = useCopy(cartUpsellEditorContent)
  const router = useRouter()
  const list = useLoad(() => api.cartUpsell.carts({}))

  // Event handlers
  const handlePreview = async () => {
    const tab = window.open('', '_blank')
    try {
      const { url } = await api.cartUpsell.previewLink(cartId ? { cartId } : {})
      if (tab) tab.location.href = url
    } catch (err) {
      tab?.close()
      toast.error(errorText(err, copy.previewFailed))
    }
  }

  // Render logic
  const carts = list.data?.carts ?? []
  const current = cartId ?? carts.find((c) => c.role === 'a')?.id ?? ''
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={copy.back}
        nativeButton={false}
        render={<Link href={CARTS} />}
      >
        <ArrowLeft aria-hidden />
      </Button>
      {carts.length > 1 ? (
        <Select
          value={current}
          onValueChange={(v) => v !== null && router.push(`${EDITOR}?cart=${v}`)}
        >
          <SelectTrigger size="sm" aria-label={copy.switchCart} className="max-w-[14rem]">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {carts.map((c) => (
              <SelectItem key={c.id} value={c.id}>
                {c.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      ) : (
        <h1 className="max-w-[14rem] truncate text-body-strong">{name}</h1>
      )}
      {current ? (
        <Button variant="ghost" size="icon-sm" aria-label={copy.rename} onClick={onRename}>
          <Pencil aria-hidden />
        </Button>
      ) : null}
      <div className="ml-auto flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-2 text-body">
          <Switch id="cu-show-items" size="sm" checked={showItems} onCheckedChange={onShowItems} />
          <label htmlFor="cu-show-items">{copy.showItems}</label>
        </div>
        <Button variant="outline" size="sm" onClick={handlePreview}>
          {copy.preview}
        </Button>
        {actions}
      </div>
    </div>
  )
}
