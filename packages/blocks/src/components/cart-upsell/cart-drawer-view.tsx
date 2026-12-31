'use client'

import { cartUpsellDrawerContent as copy } from '../../data/cart-upsell-drawer'
import Icon from '../icon'
import CartDrawerAddons from './cart-drawer-addons'
import CartDrawerCode from './cart-drawer-code'
import CartDrawerCustom from './cart-drawer-custom'
import CartDrawerDelivery from './cart-drawer-delivery'
import CartDrawerLine from './cart-drawer-line'
import CartDrawerNotes from './cart-drawer-notes'
import CartDrawerRewards from './cart-drawer-rewards'
import CartDrawerSummary from './cart-drawer-summary'
import CartDrawerTimer from './cart-drawer-timer'
import CartDrawerUpsells from './cart-drawer-upsells'
import { drawerStyleVars, ICON_BUTTON, MUTED_TEXT, PRIMARY_BUTTON } from './cart-upsell-styles'
import type {
  DrawerActions,
  DrawerData,
  DrawerLook,
  DrawerRefusal,
  DrawerSectionKey,
  DrawerTheme,
} from './cart-upsell-types'
import { footerSections, sectionShown, shownSections } from './drawer-rules'

type CartDrawerViewProps = {
  look: DrawerLook
  /** Null while the first read runs. */
  data: DrawerData | null
  failed?: boolean | undefined
  pending: boolean
  actions: DrawerActions
  /** Market prefix for links (`/ae`), or empty. */
  prefix?: string | undefined
  /** The editor's preview (the timer shows its full time and stores nothing). */
  preview?: boolean | undefined
  /** The store theme's colours, when read on the server; else the page's theme variables. */
  theme?: DrawerTheme | null | undefined
  /** The last add the cart refused: its reason shows by the button pressed. */
  refused?: DrawerRefusal | null | undefined
}

const HEADER: ReadonlySet<DrawerSectionKey> = new Set(['announcement', 'timer', 'rewards'])
const BODY: ReadonlySet<DrawerSectionKey> = new Set(['lineItems', 'upsells', 'notes', 'addons'])
const SUMMARY = new Set(['savings', 'subtotal', 'trust', 'paymentIcons', 'checkout'] as const)
type SummaryKey = typeof SUMMARY extends Set<infer K> ? K : never

const isSummary = (k: DrawerSectionKey): k is SummaryKey => SUMMARY.has(k as SummaryKey)

/**
 * The Cart drawer & upsells panel: header with the count and close, then the merchant's
 * sections in their order (announcement and rewards on top, lines and upsells scrolling, the
 * footer fixed at the bottom). Shared by the storefront drawer and the editor's live preview.
 */
export default function CartDrawerView({
  look,
  data,
  failed,
  pending,
  actions,
  prefix = '',
  preview,
  theme,
  refused,
}: CartDrawerViewProps) {
  // Helpers
  const on = (k: DrawerSectionKey) => sectionShown(look, k)

  const showRewards = (key: DrawerSectionKey) =>
    key === 'rewards' && data?.rewards && (data.lines.length > 0 || look.rewards.showOnEmpty)

  // Event handlers
  const handleGift = (variantId: string) => actions.onAdd(variantId, 'gift')

  // Render logic
  // Every section draws only when switched on (`sectionShown`): header, body and footer alike.
  const ordered = shownSections(look)
  // Trust badges and payment icons under Checkout; the summary note just above its button.
  const footer = footerSections(ordered)
  const empty = data !== null && data.lines.length === 0
  // The empty cart shows Recommendations (its own module); a filled one the Upsells.
  const upsellsShown = data !== null && (empty ? on('recommendations') : on('upsells'))
  // Beside the drawer on wide screens: inside it only on phones.
  const upsellsClass = look.upsells.placement === 'side' ? 'lg:hidden' : ''
  const layout = look.settings.layout
  const upsellSize =
    layout === 'compact' ? 'compact' : layout === 'upsellFirst' ? 'large' : undefined

  return (
    <div
      className="cu-drawer flex h-full w-full flex-col bg-(--cu-bg) text-(--cu-ink) antialiased"
      style={drawerStyleVars(look, theme)}
      aria-busy={pending || undefined}
      // The Loyalty app's points box stays on the cart page, not in this slim footer.
      data-kl-skip=""
    >
      <div className="flex items-center justify-between gap-3 px-4 py-2.5">
        <h2 className="m-0 text-[0.875rem]! font-bold! normal-case! tracking-normal! text-(--cu-ink)!">
          {look.settings.title}
          {look.settings.showCount && data ? ` • ${data.itemCount}` : null}
        </h2>
        <button
          type="button"
          className={ICON_BUTTON}
          aria-label={copy.close}
          onClick={actions.onClose}
        >
          <Icon name="close" size={18} />
        </button>
      </div>

      {ordered
        .filter((k) => HEADER.has(k))
        .map((k) =>
          k === 'announcement' && look.announcement.text ? (
            <p
              key={k}
              className="m-0 bg-(--cu-surface) px-4 py-2 text-center text-[0.8125rem] text-(--cu-ink)"
            >
              {look.announcement.text}
            </p>
          ) : k === 'timer' && data && !empty ? (
            <CartDrawerTimer key={k} timer={look.timer} preview={preview} />
          ) : showRewards(k) && data?.rewards ? (
            <CartDrawerRewards
              key={k}
              rewards={data.rewards}
              pending={pending}
              onAdd={handleGift}
              refused={refused}
            />
          ) : null,
        )}

      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain">
        {failed ? (
          <p className={`${MUTED_TEXT} m-0 px-4 py-10 text-center`}>{copy.failed}</p>
        ) : data === null ? (
          <p className={`${MUTED_TEXT} m-0 px-4 py-10 text-center`}>{copy.loading}</p>
        ) : empty ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-4 px-5 py-10 text-center">
            <p className="m-0 text-[1rem] font-medium text-(--cu-ink)">
              {look.settings.emptyTitle}
            </p>
            <a className={`${PRIMARY_BUTTON} max-w-56`} href={`${prefix}${look.settings.emptyUrl}`}>
              {look.settings.emptyButton}
            </a>
          </div>
        ) : null}
        {data && !empty
          ? ordered
              .filter((k) => BODY.has(k))
              .map((k) =>
                k === 'lineItems' ? (
                  // The side padding sits on a div, as on the upsell cards: the storefront's
                  // unlayered `ul { padding: 0 }` reset (blocks base.css) beats a layered `px-4`.
                  <div key={k} className="px-4">
                    <ul className="m-0 list-none p-0">
                      {data.lines.map((l) => (
                        <CartDrawerLine
                          key={l.id}
                          line={l}
                          options={look.lineItems}
                          compact={layout === 'compact'}
                          pending={pending}
                          onQuantity={actions.onQuantity}
                          onSwapVariant={actions.onSwapVariant}
                        />
                      ))}
                    </ul>
                  </div>
                ) : k === 'notes' ? (
                  <CartDrawerNotes
                    key={k}
                    title={look.notes.title}
                    placeholder={look.notes.placeholder}
                    preview={preview}
                  />
                ) : k === 'addons' ? (
                  <CartDrawerAddons
                    key={k}
                    addons={data.addons}
                    pending={pending}
                    onAdd={(id) => actions.onAdd(id, 'addon')}
                    onRemove={(lineId) => actions.onQuantity(lineId, 0)}
                    refused={refused}
                  />
                ) : upsellsShown ? (
                  <div key={k} className={upsellsClass}>
                    <CartDrawerUpsells
                      upsells={data.upsells}
                      title={look.upsells.title}
                      look={look.upsells}
                      gap={data.upsellGap}
                      size={upsellSize}
                      pending={pending}
                      onAdd={actions.onAdd}
                      refused={refused}
                    />
                  </div>
                ) : null,
              )
          : null}
        {data && empty && upsellsShown ? (
          <div className={upsellsClass}>
            <CartDrawerUpsells
              upsells={data.upsells}
              title={look.upsells.emptyTitle}
              look={look.upsells}
              options={false}
              pending={pending}
              onAdd={actions.onAdd}
              refused={refused}
            />
          </div>
        ) : null}
        {data ? <CartDrawerCustom custom={look.custom} preview={preview} /> : null}
      </div>

      {data && !empty ? (
        <div className="flex flex-col gap-2.5 border-t border-(--cu-line) px-4 py-3">
          <CartDrawerDelivery delivery={look.delivery} deliveryBy={data.deliveryBy} />
          {footer.keys.map((k) =>
            k === 'discountCode' ? (
              <CartDrawerCode
                key={k}
                linkText={look.footer.codeLinkText}
                code={data.code}
                rejected={data.codeRejected}
                pending={pending}
                onApply={actions.onApplyCode}
                onRemove={actions.onRemoveCode}
              />
            ) : isSummary(k) ? (
              <CartDrawerSummary
                key={k}
                part={k}
                data={data}
                footer={look.footer}
                checkoutHref={`${prefix}/checkout`}
                withNote={footer.noteInCheckout}
              />
            ) : null,
          )}
        </div>
      ) : null}
    </div>
  )
}
