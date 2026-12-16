import type { CardProduct } from '../../types'
import Picture from '../picture'
import { ORBIT } from './orbit-styles'

export type KitOrbitItemProps = {
  id?: string | undefined
  /** The product this place shows, found when the page resolves. */
  resolved?: Pick<CardProduct, 'handle' | 'title' | 'images'> | null | undefined
  editing?: boolean | undefined
}

/** One product of an Orbit: its picture in a circle, linked. No product, no circle. */
export default function KitOrbitItem({ id, resolved, editing = false }: KitOrbitItemProps) {
  // Early returns
  const image = resolved?.images[0]
  if (!resolved || !image)
    return editing ? (
      <span data-block-id={id} data-orbit="" className={ORBIT.item}>
        <span className={ORBIT.disc} />
      </span>
    ) : null

  return (
    <a
      data-block-id={id}
      data-orbit=""
      href={`/products/${resolved.handle}`}
      className={ORBIT.item}
    >
      <span className={ORBIT.disc}>
        <Picture
          image={image}
          alt={image.alt || resolved.title}
          sizes="(min-width: 990px) 18vw, 68vw"
          fill
        />
      </span>
    </a>
  )
}
