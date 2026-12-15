'use client'

import { useProductScope } from '../blocks-theme/blocks-product-scope'
import Picture from '../picture'
import { PRODUCT_PICTURE as P } from './product-piece-styles'

export type KitProductPictureProps = {
  id?: string | undefined
  ratio: 'square' | 'portrait' | 'wide'
  /** A soft ground with air round the picture, else edge to edge. */
  ground: boolean
  /** The second picture shows while the pointer is on it. */
  second: boolean
}

/** One big picture of the Product around it, without the gallery's thumbnails. */
export default function KitProductPicture({ id, ratio, ground, second }: KitProductPictureProps) {
  // Hooks
  const { product, images } = useProductScope()

  // Early returns
  const [first, next] = images
  if (!product || !first) return null

  // Render logic
  const swap = second && next
  const sizes = '(min-width: 990px) 55vw, 100vw'

  return (
    <div
      data-block-id={id}
      className={`${P.root} ${P.ratio[ratio] ?? P.ratio.square} ${ground ? P.ground : ''}`}
    >
      <span className={P.box}>
        <span className={`${P.first} ${swap ? P.fades : ''}`}>
          <Picture
            image={first}
            alt={first.alt || product.title}
            sizes={sizes}
            placeholder={false}
            fill
          />
        </span>
        {swap ? (
          <span aria-hidden="true" className={P.second}>
            <Picture image={next} alt="" sizes={sizes} placeholder={false} fill />
          </span>
        ) : null}
      </span>
    </div>
  )
}
