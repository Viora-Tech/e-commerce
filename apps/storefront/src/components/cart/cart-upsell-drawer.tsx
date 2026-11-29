'use client'

import { CART_ADDED_EVENT } from '@commerce/blocks'
import {
  CartDrawerFrame,
  CartDrawerView,
  cartUpsellDrawerContent as copy,
  type DrawerActions,
  type DrawerData,
  type DrawerLook,
} from '@commerce/blocks/cart-upsell'
import { useEffect, useRef, useState, useTransition } from 'react'
import { addLineAction, setQuantityAction } from '@/lib/cart-actions'
import { cartUpsellDrawerAction, swapLineVariantAction } from '@/lib/cart-upsell-actions'
import { applyDiscountAction, removeDiscountAction } from '@/lib/discount-actions'

type CartUpsellDrawerProps = {
  /** The published drawer's look and words. */
  look: DrawerLook
  /** Open on every add to cart (Settings › Open on add). */
  openOnAdd: boolean
  /** The market's path prefix (`/ae`), or empty. */
  prefix: string
}

/** How long the slide-out runs before the dialog really closes. */
const CLOSE_MS = 300

/** A click on a link to the cart page (the header's bag, in our themes and imported ones). */
function cartLinkOf(target: EventTarget | null, prefix: string): HTMLAnchorElement | null {
  const a = (target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null
  if (!a || a.closest('.cu-drawer')) return null
  if (a.classList.contains('header__cart-link')) return a
  try {
    const url = new URL(a.href, location.href)
    const path = url.pathname.replace(/\/$/, '')
    return url.origin === location.origin && (path === '/cart' || path === `${prefix}/cart`)
      ? a
      : null
  } catch {
    return null
  }
}

/**
 * The Cart drawer & upsells app's drawer, while it is live: opens from the header's bag and on
 * add to cart (our themes' product form and an imported theme's `/cart/add`, `lib/liquid-shim.ts`),
 * in place of the theme's own drawer. Every change goes through a server action and the drawer
 * then reads the cart again, so what it shows is what checkout charges.
 */
export default function CartUpsellDrawer({ look, openOnAdd, prefix }: CartUpsellDrawerProps) {
  // Hooks
  const dialog = useRef<HTMLDialogElement>(null)
  const [data, setData] = useState<DrawerData | null>(null)
  const [failed, setFailed] = useState(false)
  const [visible, setVisible] = useState(false)
  const [pending, startTransition] = useTransition()

  useEffect(() => {
    const load = () =>
      cartUpsellDrawerAction()
        .then((d) => {
          setFailed(d === null)
          setData(d)
        })
        .catch(() => setFailed(true))
    const open = () => {
      const el = dialog.current
      if (el && !el.open) {
        el.showModal()
        document.documentElement.classList.add('cart-drawer-open')
        requestAnimationFrame(() => setVisible(true))
      }
      void load()
    }
    const onAdded = () => (openOnAdd ? open() : void load())
    const onClick = (e: MouseEvent) => {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return
      if (!cartLinkOf(e.target, prefix)) return
      e.preventDefault()
      e.stopPropagation()
      open()
    }
    // Capture: an imported theme's own drawer script must not see the click first.
    document.addEventListener('click', onClick, true)
    window.addEventListener(CART_ADDED_EVENT, onAdded)
    return () => {
      document.removeEventListener('click', onClick, true)
      window.removeEventListener(CART_ADDED_EVENT, onAdded)
    }
  }, [openOnAdd, prefix])

  // Helpers
  const refresh = async () => setData(await cartUpsellDrawerAction())
  const run = (work: () => Promise<unknown>) =>
    startTransition(async () => {
      await work()
      await refresh()
    })

  // Event handlers
  const handleClose = () => {
    setVisible(false)
    document.documentElement.classList.remove('cart-drawer-open')
    setTimeout(() => dialog.current?.close(), CLOSE_MS)
  }

  const handleCancel = (e: React.SyntheticEvent<HTMLDialogElement>) => {
    e.preventDefault()
    handleClose()
  }

  const handleApplyCode = async (code: string) => {
    const r = await applyDiscountAction(code)
    await refresh()
    return r.ok ? null : copy.codeFailed
  }

  // Render logic
  const actions: DrawerActions = {
    onClose: handleClose,
    onQuantity: (lineId, quantity) => run(() => setQuantityAction(lineId, quantity)),
    onSwapVariant: (lineId, variantId) => run(() => swapLineVariantAction(lineId, variantId)),
    onAdd: (variantId) => run(() => addLineAction(variantId, 1)),
    onApplyCode: handleApplyCode,
    onRemoveCode: () => run(() => removeDiscountAction()),
  }

  return (
    <dialog
      ref={dialog}
      className="m-0 size-full max-h-none max-w-none border-0 bg-transparent p-0 backdrop:bg-transparent"
      aria-label={look.settings.title}
      onCancel={handleCancel}
    >
      <CartDrawerFrame look={look} visible={visible} onBackdrop={handleClose}>
        <CartDrawerView
          look={look}
          data={data}
          failed={failed}
          pending={pending}
          actions={actions}
          prefix={prefix}
        />
      </CartDrawerFrame>
    </dialog>
  )
}
