'use client'

import { Truck } from '@commerce/ui/icons'
import { createElement, useState } from 'react'
import { toast } from 'sonner'
import { appIcon } from '@/apps/app-icons'
import {
  isRunnable,
  ORDER_ACTION_PROCEDURES,
  type OrderActionButton,
} from '@/apps/order-action-procedures'
import {
  actionLabel,
  actionsFor,
  linkPath,
  type OrderAction,
  type OrderActionGroup,
  type OrderActionTarget,
  type OrderFacts,
  shipmentHref,
} from '@/apps/order-actions'
import AppLogo from '@/components/apps/app-logo'
import type { ActionItem } from '@/components/layout/action-menu'
import { orderAppActionsContent } from '@/data/order-app-actions'
import { useCopy, useLocale } from '@/hooks/use-copy'
import { errorText } from '@/lib/api-errors'
import { useRouter } from '@/lib/navigation'
import { useOrderAppStates } from './use-order-app-states'

/** An app logo at a menu icon's size (1rem), its glyph or image scaled inside. */
const APP_LOGO_CLASS = 'size-4 rounded-[0.25rem] [&>img]:size-3 [&>svg]:size-2.5'

/** The groups with every `whenState` test dropped: what a menu offers before the states answer. */
const ungated = (groups: readonly OrderActionGroup[]): OrderActionGroup[] =>
  groups.map((g) => ({ ...g, actions: g.actions.map(({ whenState: _, ...a }) => a) }))

/** The bulk Create shipment dialog's orders, and the courier to start on (none: compare all). */
type ShippingWith = { orderIds: string[]; providerId?: string | undefined }

/**
 * Installed apps' order actions as menu items, Shopify style: each app's name heads its
 * actions, each with the app's icon. Runs them too: a link opens its admin route, Create
 * shipment opens the order's Create shipment page (several orders: `shipping` opens the bulk
 * dialog), a procedure calls the API and toasts its answer (with its View, Download or Open
 * buttons), then `onDone` reloads. `orderIds` are the orders on screen (the page's one, the
 * list's rows): their app states are asked for, for actions gated by `whenState`.
 */
export function useOrderAppActions(
  groups: readonly OrderActionGroup[],
  onDone: () => void,
  orderIds: readonly string[] = [],
) {
  // Hooks
  const copy = useCopy(orderAppActionsContent)
  const locale = useLocale()
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [shipping, setShipping] = useState<ShippingWith | null>(null)
  const states = useOrderAppStates(groups, orderIds)

  // Helpers
  const toastButton = (b: OrderActionButton) => ({
    label: b.label,
    onClick: () => {
      if (b.href) router.push(b.href)
      else b.run?.().catch((err: unknown) => toast.error(errorText(err, copy.failed)))
    },
  })

  const run = async (action: OrderAction, orderIds: string[]) => {
    const h = action.handler
    const [first] = orderIds
    if (!first) return
    if (h.type === 'link') {
      router.push(linkPath(h.path, orderIds))
      return
    }
    if (h.type === 'shipment') {
      if (orderIds.length === 1) router.push(shipmentHref(first, h.providerId))
      else setShipping({ orderIds, providerId: h.providerId })
      return
    }
    const call = ORDER_ACTION_PROCEDURES[h.procedure]
    if (!call) return
    setBusy(true)
    try {
      const result = await call(orderIds, copy)
      // It opened its own dialog: that one says when something is done.
      if (!result) return
      toast.success(result.message, {
        action: result.action ? toastButton(result.action) : undefined,
        cancel: result.secondary ? toastButton(result.secondary) : undefined,
        // Long enough to reach for View or Download.
        duration: result.action ? 10_000 : undefined,
      })
      states.forget(orderIds)
      onDone()
      // App counts in the sidebar (GST "Queue N") come from the server layout: read it again.
      router.refresh()
    } catch (err) {
      toast.error(errorText(err, copy.failed))
    } finally {
      setBusy(false)
    }
  }

  /**
   * Menu items for one menu: `order` filters by the actions' conditions (none on the bulk bar).
   * Each courier app's own "Create shipment" is folded into one (owner, 11 Nov): the order page
   * and the row menu already have it, and the bulk bar gets a single Create shipment that
   * compares every connected courier.
   */
  const items = (
    target: OrderActionTarget,
    order: OrderFacts | null,
    orderIds: string[],
  ): ActionItem[] => {
    const [first] = orderIds
    const runnable = (a: OrderAction) => isRunnable(a.handler)
    const have = first && order ? states.statesOf(first) : null
    /* Until the app states answer (or when asking failed) the actions they gate show disabled
       rather than missing, so the Apps group never looks empty; opening the menu asks again. */
    const waiting = Boolean(first && order && have === null)
    const found = waiting
      ? actionsFor(ungated(groups), target, order, runnable)
      : actionsFor(groups, target, order, runnable, have)
    const gated = new Set(
      groups.flatMap((g) =>
        g.actions.filter((a) => a.whenState?.length).map((a) => `${g.appId}/${a.id}`),
      ),
    )
    const anyShipment = found.some((g) => g.actions.some((a) => a.handler.type === 'shipment'))
    const appItems = found.flatMap((g) =>
      g.actions
        .filter((a) => a.handler.type !== 'shipment')
        .map((a, i) => ({
          id: `app:${g.appId}/${a.id}`,
          label: actionLabel(a, locale),
          icon: appIcon(g.icon),
          // The app's own logo (as on the Apps page), small, in the icon's place.
          media: createElement(AppLogo, {
            id: g.appId,
            icon: g.icon,
            size: 28,
            className: APP_LOGO_CLASS,
          }),
          heading: i === 0 ? g.appName : undefined,
          disabled: busy || (waiting && gated.has(`${g.appId}/${a.id}`)),
          onSelect: () => void run(a, orderIds),
        })),
    )
    if (target !== 'bulk' || !anyShipment || orderIds.length === 0) return appItems
    return [
      {
        id: 'create-shipment',
        label: copy.createShipment,
        icon: Truck,
        disabled: busy,
        onSelect: () => setShipping({ orderIds }),
      },
      ...appItems,
    ]
  }

  return {
    items,
    busy,
    shipping,
    closeShipping: () => setShipping(null),
    /** Asks again for app states still unknown (a menu just opened). */
    retryStates: states.retry,
  }
}
