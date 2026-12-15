import type { SlotRender } from '../../slot-types'
import KitLaterPiece from './kit-later-piece'
import { holdsProducts } from './later'

type Later = NonNullable<NonNullable<Parameters<SlotRender>[0]>['later']>

/** A slot's rule: from the `first`th block on, one that holds products keeps a place instead. */
export const laterFrom =
  (first: number): Later =>
  (child, index) => {
    const id = child.props.id
    return index >= first && typeof id === 'string' && holdsProducts(child) ? (
      <KitLaterPiece key={id} id={id} />
    ) : undefined
  }
