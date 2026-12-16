'use client'

import { blocksCardContent as copy } from '../../data/blocks-theme-card'
import BlocksCardHint from './blocks-card-hint'
import { cardProductOf, useCardScope } from './blocks-card-scope'
import { BOXED, TITLE } from './blocks-card-styles'

type BlocksCardTitleProps = {
  /** In the store's page inside the editor: this block's id, so a click or outline finds it. */
  blockId?: string | undefined
  /** In the theme editor (a hint shows outside a card). */
  editing?: boolean | undefined
  size?: keyof typeof TITLE.sizes | undefined
  lines?: keyof typeof TITLE.lines | undefined
  showVendor?: boolean | undefined
  /** Room for two lines even when the name needs one. */
  reserve?: boolean | undefined
  /** Leave the brand out of a name that starts with it ("Pulsar X2" reads "X2"). */
  hideBrand?: boolean | undefined
  font?: 'body' | 'heading' | undefined
}

/** The name without its brand in front; whole when nothing would be left. */
const withoutBrand = (title: string, vendor: string | null) => {
  const brand = vendor?.trim().toLowerCase()
  if (!brand || !title.toLowerCase().startsWith(`${brand} `)) return title
  return title.slice(brand.length).trim() || title
}

/**
 * The card's product title, which is the card's link: its box stretches over the whole card, so
 * the picture and the space around open the product too. The brand can sit above it.
 */
export default function BlocksCardTitle({
  blockId,
  editing = false,
  size = 'small',
  lines = 'two',
  showVendor = false,
  reserve = false,
  hideBrand = false,
  font = 'body',
}: BlocksCardTitleProps) {
  // Hooks
  const scope = useCardScope()

  // Early returns
  if (!scope.inCard) return editing ? <BlocksCardHint text={copy.hints.outsideCard} /> : null
  const product = cardProductOf(scope)
  if (!product) return null

  // Render logic
  const sample = product === 'sample'
  const full = sample ? copy.sample.title : product.title
  const vendor = sample ? copy.sample.vendor : product.vendor
  const title = hideBrand ? withoutBrand(full, vendor) : full
  const type = scope.boxed ? BOXED.title : `${TITLE.type} ${TITLE.sizes[size] ?? TITLE.sizes.small}`
  const classes = `${TITLE.base} ${type} ${TITLE.lines[lines] ?? ''}${reserve ? ` ${TITLE.reserve}` : ''}${font === 'heading' ? ` ${TITLE.headingFont}` : ''}`

  return (
    <div data-block-id={blockId} className="flex min-w-0 flex-col gap-0.5">
      {showVendor && vendor ? <span className={TITLE.vendor}>{vendor}</span> : null}
      {/* An imported theme's reveal script would wrap the words, which breaks the two-line limit. */}
      <h3 className={classes} data-heading-no-mask="">
        {sample ? (
          title
        ) : (
          <a
            href={`/products/${product.handle}`}
            className={reserve && !scope.boxed ? `${TITLE.link} ${TITLE.linkAiry}` : TITLE.link}
            {...(title === full ? {} : { 'aria-label': full })}
          >
            {title}
          </a>
        )}
      </h3>
    </div>
  )
}
