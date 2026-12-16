/**
 * The product page's main section (our own `MainProduct` with the theme's settings): a breadcrumb
 * line over two columns, the pictures on a lit stage at 60 per cent and the buy box in a panel.
 *
 * Sizes from `section-product.css` and `snippets/revamp-product.liquid`: 32 px above, 12 px under
 * the breadcrumbs, 16 px between the columns, the panel's blocks 20 px apart with 32 px around
 * them (16 on a phone).
 */
import type { Ctx, LiquidProps, Node } from './kit'

const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
const rows = <T>(v: unknown) => (Array.isArray(v) ? (v as T[]) : [])

export function mainProduct(p: LiquidProps, ctx: Ctx): Node {
  const { n } = ctx
  const on = (key: string) => p[key] !== false
  const accordions = rows<{ title?: string; body?: string; metafieldKey?: string }>(p.accordions)

  const details = [
    n('BlocksProductTitle', { size: 'buyBox', showVendor: p.showVendor === true }),
    ...(on('showRating') ? [n('BlocksProductRating', { invite: on('showRatingInvite') })] : []),
    n('BlocksProductPrice', {
      size: 'buyBox',
      showSaving: p.showSaving !== false,
      showTaxNote: p.showTaxNote !== false,
    }),
    ...(on('showEmiHint') ? [n('KitProductEmi')] : []),
    ...(on('showPaymentSignals') && on('showUpiPrice')
      ? [
          n('KitProductUpi', {
            note: text(p.paymentNote),
            heading: text(p.offerHeading),
            body: text(p.offerBody),
            helpLabel: text(p.offerSupportLabel),
            helpLink: text(p.offerSupportUrl),
            previewPercent: Number(p.upiPercent) || 2,
          }),
        ]
      : []),
    n('BlocksVariantPicker', { look: 'soft' }),
    ...(on('showStockBar')
      ? [n('KitProductStock', { threshold: Number(p.stockThreshold) || 25 })]
      : []),
    n('BlocksBuyButtons', { full: true, stockAbove: on('showStockBar') }),
    ...(on('showSpecs') ? [n('KitProductSpecs', { lines: text(p.specFields) })] : []),
    ...(on('showTrustBadges')
      ? [
          n('KitProductTrust', {
            tiles: rows(p.trustBadges),
            askLabel: text(p.trustWhatsappLabel),
            askNumber: text(p.whatsappNumber),
            askMessage: text(p.whatsappMessage),
          }),
        ]
      : []),
    ...(on('showAccordions') && accordions.length > 0
      ? [
          n('KitProductFolds', {
            rows: accordions.map((a) => ({
              title: text(a.title),
              field: text(a.metafieldKey),
              text: text(a.body),
            })),
            specLines: text(p.specRows),
            policies: on('showPolicyPanels'),
          }),
        ]
      : []),
  ]

  return n(
    'BlocksMainProduct',
    {
      direction: 'column',
      align: 'stretch',
      contentWidth: 'wide',
      gap: 12,
      paddingTop: 32,
      // The panel's shadow needs it; the sections under it start right after.
      paddingBottom: 64,
    },
    [
      n('KitProductTrail'),
      n('KitColumns', { columns: 2, ratio: 'product', gap: 16 }, [
        n('BlocksGroup', { _name: 'Pictures', width: 'fill', mobileWidth: 'fill' }, [
          n('BlocksProductGallery', {
            lit: true,
            lens: p.lensZoom === true,
            layout: p.galleryLayout === 'stacked' ? 'stacked' : 'thumbnails',
          }),
        ]),
        n(
          'BlocksGroup',
          {
            _name: 'Buy box',
            surface: 'panel',
            width: 'fill',
            mobileWidth: 'fill',
            gap: 20,
            padding: { top: 32, bottom: 32, left: 32, right: 32 },
            phonePadding: 16,
          },
          details,
        ),
      ]),
    ],
  )
}
