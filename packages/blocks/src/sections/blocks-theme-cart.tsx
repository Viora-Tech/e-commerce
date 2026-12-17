import BlocksCardHint from '../components/blocks-theme/blocks-card-hint'
import { PHONE_BAR } from '../components/blocks-theme/blocks-cart-look-styles'
import BlocksCartPageCheckout from '../components/blocks-theme/blocks-cart-page-checkout'
import BlocksCartPageFree from '../components/blocks-theme/blocks-cart-page-free'
import BlocksCartPageLines from '../components/blocks-theme/blocks-cart-page-lines'
import BlocksCartPageNote from '../components/blocks-theme/blocks-cart-page-note'
import BlocksCartPageSummary from '../components/blocks-theme/blocks-cart-page-summary'
import BlocksCartPageTitle from '../components/blocks-theme/blocks-cart-page-title'
import BlocksCartSkipped from '../components/blocks-theme/blocks-cart-skipped'
import BlocksSectionFrame, {
  type BlocksSectionFrameProps,
} from '../components/blocks-theme/blocks-section-frame'
import { blocksCartContent as cc } from '../data/blocks-theme-cart'
import { asSlot } from '../slot-types'
import type { BlocksCartView } from '../types'
import {
  block,
  C,
  isEditing,
  L,
  leafDefaults,
  leafLayout,
  type PuckProp,
  SECTION_GROUP_DEFAULTS,
  sectionGroupShape,
  segments,
  slot,
  yesNo,
} from './blocks-theme-fields'
import { type Configs, nodeOf } from './blocks-theme-page'
import type { SectionMetadata } from './dynamic'

/**
 * SOURCE OF TRUTH KEYWORDS: Blocks theme cart page, cart lines, cart note, free shipping bar
 * WHAT:  The Blocks theme's cart page ("Cart page") as groups and blocks: Cart title, then Cart
 *        contents (a group shown while the cart has items) holding the lines with quantity and
 *        Remove, a note, and a summary group of the free shipping bar, the totals and Check out;
 *        and an Empty state group for an empty cart. Data is the route's `metadata.cartView`
 *        (the storefront's own cart loaders); quantity changes call its own cart action. No
 *        cart drawer: the Waimers one stays unpublished on purpose.
 * WHERE: `./blocks-theme.tsx` merges these in; Blocks themes open the cart template as this.
 */

const meta = (puck: PuckProp | undefined) => (puck?.metadata ?? {}) as SectionMetadata

/** A cart block's body: drawn with the page's cart, a hint in the editor without one. */
const withCart = (
  puck: PuckProp | undefined,
  draw: (view: BlocksCartView, editing: boolean) => React.ReactNode,
) => {
  const view = meta(puck).cartView
  const editing = isEditing(puck)
  if (view) return draw(view, editing)
  return editing ? <BlocksCardHint text={cc.hints.noCart} /> : null
}

function cartLeaves(): Configs {
  return {
    BlocksCartTitle: block(
      'BlocksCartTitle',
      {
        fields: {
          heading: C({ type: 'text', label: cc.fields.heading }),
          showCount: C(yesNo(cc.fields.showCount)),
          // Added later with no defaults: a title saved before them draws the same.
          look: C({
            ...segments(cc.fields.look, [
              ['plain', cc.fields.plain],
              ['tight', cc.fields.tight],
            ]),
            unset: 'plain',
          }),
          showBack: C({ ...yesNo(cc.fields.showBack), unset: false }),
          ...leafLayout(false),
        },
      },
      { heading: cc.defaults.heading, showCount: true, ...leafDefaults(false) },
      ({ puck, heading, showCount, look, showBack }) => (
        <BlocksCartPageTitle
          view={meta(puck).cartView}
          heading={heading as string}
          showCount={showCount !== false}
          look={look === 'tight' ? 'tight' : 'plain'}
          showBack={showBack === true}
        />
      ),
    ),
    BlocksCartLines: block(
      'BlocksCartLines',
      {
        fields: {
          imageSize: L(
            segments(cc.fields.imageSize, [
              ['small', cc.fields.small],
              ['medium', cc.fields.medium],
              ['large', cc.fields.large],
            ]),
          ),
          look: C({
            ...segments(cc.fields.look, [
              ['plain', cc.fields.plain],
              ['soft', cc.fields.soft],
            ]),
            unset: 'plain',
          }),
          ...leafLayout(false),
        },
      },
      { imageSize: 'medium', ...leafDefaults(false), width: 'fill' },
      ({ puck, imageSize, look }) =>
        withCart(puck, (view, editing) => (
          <>
            {look === 'soft' ? <BlocksCartSkipped skipped={view.skipped} /> : null}
            <BlocksCartPageLines
              view={view}
              setQuantity={editing ? undefined : meta(puck).cartActions?.setQuantity}
              imageSize={imageSize as 'medium'}
              look={look === 'soft' ? 'soft' : 'plain'}
            />
          </>
        )),
    ),
    BlocksCartNote: block(
      'BlocksCartNote',
      {
        fields: {
          label: C({ type: 'text', label: cc.fields.label }),
          placeholder: C({ type: 'text', label: cc.fields.placeholder }),
          ...leafLayout(false),
        },
      },
      {
        label: cc.defaults.noteLabel,
        placeholder: cc.defaults.notePlaceholder,
        ...leafDefaults(false),
        width: 'fill',
      },
      ({ puck, label, placeholder }) =>
        withCart(puck, (view, editing) =>
          view.lines.length > 0 ? (
            <BlocksCartPageNote
              label={label as string}
              placeholder={placeholder as string}
              editing={editing}
            />
          ) : null,
        ),
    ),
    BlocksFreeShipping: block(
      'BlocksFreeShipping',
      { fields: { ...leafLayout(false) } },
      { ...leafDefaults(false), width: 'fill' },
      ({ puck }) =>
        withCart(puck, (view, editing) =>
          view.freeShippingPaise === null && editing ? (
            <BlocksCardHint text={cc.hints.noThreshold} />
          ) : (
            <BlocksCartPageFree view={view} />
          ),
        ),
    ),
    BlocksCartSummary: block(
      'BlocksCartSummary',
      {
        fields: {
          look: C({
            ...segments(cc.fields.look, [
              ['plain', cc.fields.plain],
              ['large', cc.fields.roomy],
            ]),
            unset: 'plain',
          }),
          showCode: C({ ...yesNo(cc.fields.showCode), unset: false }),
          showFree: C({ ...yesNo(cc.fields.showFree), unset: false }),
          showUpi: C({ ...yesNo(cc.fields.showUpi), unset: false }),
          showEmi: C({ ...yesNo(cc.fields.showEmi), unset: false }),
          ...leafLayout(false),
        },
      },
      { ...leafDefaults(false), width: 'fill' },
      ({ puck, look, showCode, showFree, showUpi, showEmi }) =>
        withCart(puck, (view) => (
          <BlocksCartPageSummary
            view={view}
            look={look === 'large' ? 'large' : 'plain'}
            code={showCode === true ? meta(puck).cartActions?.discountField : undefined}
            showFree={showFree === true}
            showUpi={showUpi === true}
            showEmi={showEmi === true}
          />
        )),
    ),
    BlocksCheckoutButton: block(
      'BlocksCheckoutButton',
      {
        fields: {
          label: C({ type: 'text', label: cc.fields.buttonLabel }),
          showMethods: C(yesNo(cc.fields.showMethods)),
          look: C({
            ...segments(cc.fields.look, [
              ['plain', cc.fields.plain],
              ['raised', cc.fields.raised],
            ]),
            unset: 'plain',
          }),
          phoneBar: C({ ...yesNo(cc.fields.phoneBar), unset: false }),
          ...leafLayout(false),
        },
      },
      { label: cc.defaults.checkout, showMethods: true, ...leafDefaults(false), width: 'fill' },
      ({ puck, label, showMethods, look, phoneBar }) =>
        withCart(puck, (view) => (
          <BlocksCartPageCheckout
            view={view}
            label={label as string}
            showMethods={showMethods !== false}
            look={look === 'raised' ? 'raised' : 'plain'}
            phoneBar={phoneBar === true}
          />
        )),
    ),
    BlocksCartContents: block(
      'BlocksCartContents',
      { fields: { content: slot } },
      { content: [] },
      ({ puck, content }) => {
        const view = meta(puck).cartView
        const editing = isEditing(puck)
        const Content = asSlot(content)
        // Only while the cart has items; the editor says so over an empty cart.
        if (view && view.lines.length === 0)
          return editing ? <BlocksCardHint text={cc.hints.contents} /> : null
        if (!view && !editing) return null
        return (
          <div className="w-full" data-slot="cart-contents">
            <Content className="flex w-full flex-col" minEmptyHeight={64} />
          </div>
        )
      },
    ),
  }
}

/** The cart blocks and the Cart page section built over them. */
export function blocksCartSections(leaves: Configs): Configs {
  const own = cartLeaves()
  const node = nodeOf({ ...leaves, ...own })
  return {
    ...own,
    BlocksMainCart: block(
      'BlocksMainCart',
      { ...sectionGroupShape({ animation: false }), padding: false },
      {
        ...SECTION_GROUP_DEFAULTS,
        gap: 32,
        paddingTop: 40,
        paddingBottom: 64,
        content: [
          node('BlocksCartTitle'),
          node('BlocksCartContents', {
            content: [
              node('BlocksGroup', {
                _name: 'Cart',
                direction: 'row',
                align: 'start',
                gap: 48,
                content: [
                  node('BlocksGroup', {
                    _name: 'Lines',
                    width: 'fill',
                    mobileWidth: 'fill',
                    gap: 24,
                    content: [node('BlocksCartLines'), node('BlocksCartNote')],
                  }),
                  node('BlocksGroup', {
                    _name: 'Summary',
                    width: 'fill',
                    mobileWidth: 'fill',
                    maxWidth: 400,
                    gap: 16,
                    borderStyle: 'solid',
                    padding: { top: 24, bottom: 24, left: 24, right: 24 },
                    content: [
                      node('BlocksFreeShipping'),
                      node('BlocksCartSummary'),
                      node('BlocksCheckoutButton'),
                    ],
                  }),
                ],
              }),
            ],
          }),
          node('BlocksEmptyState', {
            content: [
              node('BlocksHeading', {
                text: cc.defaults.emptyHeading,
                size: 'h3',
                alignment: 'center',
              }),
              node('BlocksText', { body: cc.defaults.emptyText, alignment: 'center' }),
              node('BlocksButton', { label: cc.defaults.emptyButton, href: '/collections/all' }),
            ],
          }),
        ],
      },
      ({ puck, ...p }) => {
        if (!meta(puck).cartView && !isEditing(puck)) return null
        return (
          <BlocksSectionFrame
            {...(p as unknown as BlocksSectionFrameProps)}
            as="section"
            slot="blocks-main-cart"
            className={PHONE_BAR.room}
          />
        )
      },
      {},
      true,
    ),
  }
}
