import type { ComponentConfig } from '@puckeditor/core'
import type { kitPagesChildren, kitPagesTypes } from '../../data/kit-added/pages'
import type { BlocksKitOptions } from '../blocks-kit'

type Added = (typeof kitPagesTypes)[number] | (typeof kitPagesChildren)[number]

/** Content page blocks of the Blocks kit (names and words in `data/kit-added/pages.ts`). */
export function kitAddedPages(_options: BlocksKitOptions): Record<Added, ComponentConfig> {
  return {}
}
