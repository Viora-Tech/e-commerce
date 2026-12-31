'use client'

import { CART_ADDED_EVENT, CART_OPEN_EVENT } from '@commerce/blocks'
import {
  CartDrawerFrame,
  CartDrawerSide,
  CartDrawerView,
  cartUpsellDrawerContent as copy,
  type DrawerActions,
  type DrawerAddSource,
  type DrawerData,
  type DrawerLook,
  type DrawerRefusal,
  type DrawerTheme,
  pickShownUpsells,
} from '@commerce/blocks/cart-upsell'
import { useEffect, useRef, useState, useTransition } from 'react'
import { addLineAction, setQuantityAction } from '@/lib/cart-actions'
import {
  cartUpsellAddAction,
  cartUpsellDrawerAction,
  cartUpsellSeenAction,
  swapLineVariantAction,
} from '@/lib/cart-upsell-actions'
import { applyDiscountAction, removeDiscountAction } from '@/lib/discount-actions'

type CartUpsellDrawerProps = {
  /**
   * The version this shopper sees (`requestCartDrawer`): its look and words, Open on add, and
   * whether it is a draft opened through the preview link (opens once by itself, records nothing).
   */
  drawer: {
    config: DrawerLook & { settings: { openOnAdd: boolean } }
    preview: boolean
    /** An imported theme's colours; null on our themes (the page's CSS variables). */
    theme: DrawerTheme | null
  }
  /** The market's path prefix (`/ae`), or empty. */
  prefix: string
}

/** How long the slide-out runs before the dialog really closes. */
const CLOSE_MS = 300

/** The preview opens by itself once per browser session. */
const PREVIEW_SEEN = 'cu-preview-opened'

/** Whether this session has not opened the preview yet (and remembers that it now has). */
function firstPreviewOpen(): boolean {
  try {
    if (sessionStorage.getItem(PREVIEW_SEEN)) return false
    sessionStorage.setItem(PREVIEW_SEEN, '1')
    return true
  } catch {
    return false
  }
}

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
export default function CartUpsellDrawer({
  drawer: { config: look, preview, theme },
  prefix,
}: CartUpsellDrawerProps) {
  // Hooks
  const dialog = useRef<HTMLDialogElement>(null)
  const [data, setData] = useState<DrawerData | null>(null)
  const [failed, setFailed] = useState(false)
  const [visible, setVisible] = useState(false)
  // The last add the cart refused, shown by the button pressed.
  const [refused, setRefused] = useState<DrawerRefusal | null>(null)
  const [pending, startTransition] = useTransition()
  // Upsell cards counted once per open (the analytics' "upsell views").
  const viewed = useRef(false)

  useEffect(() => {
    const load = () =>
      cartUpsellDrawerAction()
        .then((d) => {
          setFailed(d === null)
          // The empty cart's automatic picks: a fresh random few of the pool on every open.
          setData(d && pickShownUpsells(d))
        })
        .catch(() => setFailed(true))
    const open = () => {
      const el = dialog.current
      if (el && !el.open) {
        el.showModal()
        document.documentElement.classList.add('cart-drawer-open')
        requestAnimationFrame(() => setVisible(true))
        viewed.current = false
        if (!preview) void cartUpsellSeenAction('drawer_open')
      }
      void load()
    }
    const onAdded = () => (look.settings.openOnAdd ? open() : void load())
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
    // The cart frame passes on a click on the page's bag this way (`lib/cart-frame.ts`).
    window.addEventListener(CART_OPEN_EVENT, open)
    if (preview && firstPreviewOpen()) open()
    return () => {
      document.removeEventListener('click', onClick, true)
      window.removeEventListener(CART_ADDED_EVENT, onAdded)
      window.removeEventListener(CART_OPEN_EVENT, open)
    }
  }, [look.settings.openOnAdd, prefix, preview])

  // Design › Add-to-cart animation, for the page's animation script (`lib/cart-motion.ts`).
  useEffect(() => {
    ;(window as unknown as { __commerceCartMotion?: string }).__commerceCartMotion =
      look.design.addAnimation ?? 'simple'
  }, [look.design.addAnimation])

  useEffect(() => {
    if (!visible || viewed.current || preview || !data || data.sample || data.upsells.length === 0)
      return
    viewed.current = true
    void cartUpsellSeenAction('upsell_view')
  }, [visible, data, preview])

  // Helpers
  const refresh = async () => {
    const d = await cartUpsellDrawerAction()
    setData(d && pickShownUpsells(d))
  }
  // The theme editor's sample lines (`data.sample`) are a picture: nothing reaches a cart.
  const run = (work: () => Promise<unknown>) => {
    if (data?.sample) return
    setRefused(null)
    startTransition(async () => {
      await work()
      await refresh()
    })
  }

  // Event handlers
  // Refused: nothing changed, so the cards stay as they are (a new read may pick others) and the
  // reason shows on the one pressed.
  const handleAdd = (variantId: string, source?: DrawerAddSource) => {
    if (data?.sample) return
    setRefused(null)
    startTransition(async () => {
      const no = await (source
        ? cartUpsellAddAction(variantId, source)
        : addLineAction(variantId, 1)
      ).catch(() => ({ error: '' }))
      if (no) setRefused({ variantId, text: no.error || copy.offers.failed })
      else await refresh()
    })
  }

  const handleClose = () => {
    setVisible(false)
    setRefused(null)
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
    onAdd: handleAdd,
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
      <CartDrawerFrame
        look={look}
        theme={theme}
        visible={visible}
        onBackdrop={handleClose}
        side={
          look.upsells.placement === 'side' ? (
            <CartDrawerSide
              look={look}
              theme={theme}
              data={data}
              pending={pending}
              onAdd={(variantId, source) => actions.onAdd(variantId, source)}
              refused={refused}
            />
          ) : null
        }
      >
        <CartDrawerView
          look={look}
          theme={theme}
          data={data}
          failed={failed}
          pending={pending}
          actions={actions}
          prefix={prefix}
          refused={refused}
        />
      </CartDrawerFrame>
    </dialog>
  )
}
