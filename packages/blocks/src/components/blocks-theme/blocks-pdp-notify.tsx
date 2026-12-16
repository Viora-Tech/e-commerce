'use client'

import { blocksProductContent as copy } from '../../data/blocks-theme-product'
import { NOTIFY } from './blocks-pdp-styles'
import { useProductScope } from './blocks-product-scope'

type BlocksPdpNotifyProps = {
  heading: string
  text: string
  /** Beside raised buttons: the theme's card surface, closer together. */
  compact?: boolean | undefined
}

/**
 * Where a sold out product's buy buttons would be: a bordered panel with the Back in stock app's
 * own signup form in it. Drawn only when the store has the app and its campaign covers the product.
 */
export default function BlocksPdpNotify({ heading, text, compact }: BlocksPdpNotifyProps) {
  // Hooks
  const { product, variant, notify } = useProductScope()

  // Early returns
  if (!product || !variant || !notify) return null

  // Render logic
  const { Form, widget, ...rest } = notify

  return (
    <div
      className={compact ? `${NOTIFY.root} ${NOTIFY.compact}` : NOTIFY.root}
      data-slot="notify-me"
    >
      <div className={NOTIFY.head}>
        <span className={NOTIFY.chip}>
          <span className={NOTIFY.dot} aria-hidden="true" />
          {copy.ui.soldOut}
        </span>
        {heading ? <p className={NOTIFY.heading}>{heading}</p> : null}
        {text ? <p className={NOTIFY.text}>{text}</p> : null}
      </div>
      <Form
        {...rest}
        key={variant.id}
        variantId={variant.id}
        widget={widget ? { ...widget, display: 'inline' } : widget}
        productTitle={product.title}
        variantTitle={variant.title ?? undefined}
      />
    </div>
  )
}
