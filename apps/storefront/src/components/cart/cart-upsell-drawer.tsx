'use client'

import {
  CART_ADD_FAILED_EVENT,
  CART_ADDED_EVENT,
  CART_ADDING_EVENT,
  CART_OPEN_EVENT,
  type CartAddFailedDetail,
  type CartAddingDetail,
} from '@commerce/blocks'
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
import { Skeleton } from '@commerce/ui/shadcn/skeleton'
import { useEffect, useRef, useState, useTransition } from 'react'
import { addLineAction, setQuantityAction } from '@/lib/cart-actions'
import { sendCartSeen } from '@/lib/cart-seen'
import {
  cartUpsellAddAction,
  cartUpsellDrawerAction,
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

/**
 * How long the drawer waits for the cart's contents before it stops showing placeholders: the
 * line just added stays, with Checkout and the cart page under it (owner, 31 Dec 2026: "even if
 * server doesn't respond user should see cart"). A later answer still fills it in.
 */
const READ_TIMEOUT_MS = 4000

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
  // Adds pressed on the page whose lines show before the cart's answer (`CART_ADDING_EVENT`).
  const [adding, setAdding] = useState<CartAddingDetail[]>([])
  // Why the cart refused a page's add, while the drawer stays open on other lines.
  const [notice, setNotice] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()
  // Upsell cards counted once per open (the analytics' "upsell views").
  const viewed = useRef(false)
  // The drawer's state as the window's listeners read it (they are set up once).
  const live = useRef({ data: null as DrawerData | null, adding: [] as CartAddingDetail[] })
  // Only the newest read counts: an older one may predate the add.
  const reads = useRef(0)
  // Adds announced and not yet answered; their lines stay until a read after the last one.
  const inFlight = useRef(0)
  // This open came from an add (closing on a refusal then leaves the page as it was).
  const byAdd = useRef(false)

  useEffect(() => {
    live.current.data = data
  }, [data])

  useEffect(() => {
    const putAdding = (next: CartAddingDetail[]) => {
      live.current.adding = next
      setAdding(next)
    }
    const load = () => {
      const id = ++reads.current
      // Only while an add's line shows: the drawer then stops waiting and offers Checkout.
      const timer = setTimeout(() => {
        if (id === reads.current && live.current.adding.length > 0) setFailed(true)
      }, READ_TIMEOUT_MS)
      return cartUpsellDrawerAction()
        .then((d) => {
          if (id !== reads.current) return
          setFailed(d === null)
          // The empty cart's automatic picks: a fresh random few of the pool on every open.
          setData(d && pickShownUpsells(d))
          if (d && inFlight.current === 0) putAdding([])
        })
        .catch(() => {
          if (id === reads.current) setFailed(true)
        })
        .finally(() => clearTimeout(timer))
    }
    // Shows the dialog at once (no network wait); true when it was closed.
    const show = () => {
      const el = dialog.current
      if (!el || el.open) return false
      el.showModal()
      document.documentElement.classList.add('cart-drawer-open')
      requestAnimationFrame(() => setVisible(true))
      viewed.current = false
      return true
    }
    const open = () => {
      const opened = show()
      if (opened) byAdd.current = false
      // The read is sent first; the stats go by beacon, never through the action queue.
      void load()
      if (opened && !preview) sendCartSeen('drawer_open')
    }
    const onAdding = (e: Event) => {
      const add = (e as CustomEvent<CartAddingDetail>).detail
      if (!look.settings.openOnAdd || !add?.variantId) return
      inFlight.current++
      setNotice(null)
      setFailed(false)
      putAdding([...live.current.adding, add])
      if (show()) {
        byAdd.current = true
        if (!preview) sendCartSeen('drawer_open')
      }
    }
    const onAdded = () => {
      const announced = inFlight.current > 0
      if (announced) inFlight.current--
      // Opened at the press: read now. Closed since by the shopper: only keep the data fresh.
      if (!look.settings.openOnAdd || (announced && !dialog.current?.open)) void load()
      else open()
    }
    const onFailed = (e: Event) => {
      const { variantId, error } = (e as CustomEvent<CartAddFailedDetail>).detail ?? {}
      if (inFlight.current > 0) inFlight.current--
      const left = [...live.current.adding]
      const at = left.findIndex((a) => a.variantId === variantId)
      if (at < 0) return
      left.splice(at, 1)
      putAdding(left)
      const known = live.current.data?.lines.length ?? 0
      // Nothing else to show: close, so the page is as it was and its button says why.
      if (byAdd.current && known === 0 && left.length === 0) closeDialog()
      else setNotice(error || copy.offers.failed)
    }
    const onClick = (e: MouseEvent) => {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return
      if (!cartLinkOf(e.target, prefix)) return
      e.preventDefault()
      e.stopPropagation()
      open()
    }
    // Capture: an imported theme's own drawer script must not see the click first.
    document.addEventListener('click', onClick, true)
    window.addEventListener(CART_ADDING_EVENT, onAdding)
    window.addEventListener(CART_ADDED_EVENT, onAdded)
    window.addEventListener(CART_ADD_FAILED_EVENT, onFailed)
    // The cart frame passes on a click on the page's bag this way (`lib/cart-frame.ts`).
    window.addEventListener(CART_OPEN_EVENT, open)
    if (preview && firstPreviewOpen()) open()
    return () => {
      document.removeEventListener('click', onClick, true)
      window.removeEventListener(CART_ADDING_EVENT, onAdding)
      window.removeEventListener(CART_ADDED_EVENT, onAdded)
      window.removeEventListener(CART_ADD_FAILED_EVENT, onFailed)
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
    sendCartSeen('upsell_view')
  }, [visible, data, preview])

  // Helpers
  const closeDialog = () => {
    setVisible(false)
    setRefused(null)
    setNotice(null)
    byAdd.current = false
    // A refused or unanswered add's line does not come back on the next open.
    if (inFlight.current === 0) {
      live.current.adding = []
      setAdding([])
    }
    document.documentElement.classList.remove('cart-drawer-open')
    setTimeout(() => dialog.current?.close(), CLOSE_MS)
  }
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

  const handleClose = () => closeDialog()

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
          adding={adding}
          Skeleton={Skeleton}
          notice={notice}
        />
      </CartDrawerFrame>
    </dialog>
  )
}
