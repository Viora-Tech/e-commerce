/**
 * The cart page (our own `MainCart` under the theme's styles): the title with a way back, the
 * lines beside a summary card, and on a phone the total and Check out pinned over the dock. The
 * theme has the free shipping bar on and the order note off (Theme settings, Cart). The cart
 * drawer is not here: the owner keeps it off.
 */
import { type Ctx, type LiquidProps, type Node, para } from './kit'

export function mainCart(_p: LiquidProps, { n }: Ctx): Node {
  const summary = n(
    'BlocksGroup',
    {
      _name: 'Summary',
      surface: 'card',
      radius: 12,
      width: 'fill',
      mobileWidth: 'fill',
      gap: 16,
      padding: { top: 32, bottom: 32, left: 32, right: 32 },
      phonePadding: 20,
    },
    [
      n('BlocksHeading', { text: 'Order summary', size: 'h3', look: 'cardName' }),
      n('BlocksCartSummary', {
        look: 'large',
        showCode: true,
        showFree: true,
        showUpi: true,
        showEmi: true,
      }),
      n('BlocksCheckoutButton', { look: 'raised', phoneBar: true }),
    ],
  )
  return n(
    'BlocksMainCart',
    {
      direction: 'column',
      align: 'stretch',
      contentWidth: 'wide',
      gap: 24,
      paddingTop: 20,
      paddingBottom: 0,
    },
    [
      n('BlocksCartTitle', { heading: 'Cart', look: 'tight', showBack: true }),
      n('BlocksCartContents', {}, [
        n('KitColumns', { columns: 2, ratio: 'cart', gap: 48 }, [
          n('BlocksGroup', { _name: 'Lines', width: 'fill', mobileWidth: 'fill' }, [
            n('BlocksCartLines', { look: 'soft' }),
          ]),
          summary,
        ]),
      ]),
      n('BlocksEmptyState', { box: 'none' }, [
        n(
          'BlocksGroup',
          {
            _name: 'Words',
            align: 'center',
            gap: 12,
            padding: { top: 40, bottom: 40, left: 0, right: 0 },
          },
          [
            n('BlocksIcon', { icon: 'bag', size: 'small', disc: true }),
            n('BlocksHeading', { text: 'Your cart is empty', size: 'h4', look: 'tight' }),
            n('BlocksText', { body: para('Find something worth gliding on.') }),
            n('BlocksButton', {
              variant: 'raised',
              label: 'Continue shopping',
              href: '/collections',
            }),
          ],
        ),
      ]),
    ],
  )
}
