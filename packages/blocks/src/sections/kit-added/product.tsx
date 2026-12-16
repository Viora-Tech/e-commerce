import type { ComponentConfig } from '@puckeditor/core'
import type { kitProductChildren, kitProductTypes } from '../../data/kit-added/product'
import type { BlocksKitOptions } from '../blocks-kit'

type Added = (typeof kitProductTypes)[number] | (typeof kitProductChildren)[number]

/** Product page blocks of the Blocks kit (names and words in `data/kit-added/product.ts`). */
export function kitAddedProduct(_options: BlocksKitOptions): Record<Added, ComponentConfig> {
  return {}
}
