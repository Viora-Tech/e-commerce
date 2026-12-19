import type { CardProduct } from '../../../types'
import Picture from '../../picture'
import { PHOTO_WORD } from './content-page-styles'
import { photoWord } from './photo-word'

type KitPhotoWordProps = {
  /** Digits only: 404. */
  word: string
  products: CardProduct[]
}

/**
 * A number spelled out in small product pictures, each a link to its product. With no product that
 * has a picture, the number in large type.
 */
export default function KitPhotoWord({ word, products }: KitPhotoWordProps) {
  // Render logic
  const pictured = products.filter((p) => p.images[0]?.url)

  // Early returns
  if (pictured.length === 0) return <h1 className={PHOTO_WORD.plain}>{word}</h1>

  return (
    <div className={PHOTO_WORD.root}>
      <h1 className="sr-only">{word}</h1>
      {photoWord(word).map((digit) => (
        <div key={digit.key} className={PHOTO_WORD.letter}>
          {digit.cells.map(({ key, at }) => {
            const product = at === null ? undefined : pictured[at % pictured.length]
            const image = product?.images[0]
            if (at === null || !product || !image) return <span key={key} aria-hidden="true" />
            // Each product is one stop for the Tab key; its other squares are for the pointer.
            const again = at >= pictured.length ? { tabIndex: -1, 'aria-hidden': true } : {}
            return (
              <a
                key={key}
                href={`/products/${product.handle}`}
                className={PHOTO_WORD.tile}
                aria-label={product.title}
                {...again}
              >
                <Picture
                  image={image}
                  alt=""
                  className={PHOTO_WORD.image}
                  loading="lazy"
                  sizes="4rem"
                  placeholder={false}
                  fill
                />
              </a>
            )
          })}
        </div>
      ))}
    </div>
  )
}
