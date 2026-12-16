import type { ComponentConfig } from '@puckeditor/core'
import type { kitOverlaysChildren, kitOverlaysTypes } from '../../data/kit-added/overlays'
import type { BlocksKitOptions } from '../blocks-kit'

type Added = (typeof kitOverlaysTypes)[number] | (typeof kitOverlaysChildren)[number]

/** Phone bar and pop-ups blocks of the Blocks kit (names and words in `data/kit-added/overlays.ts`). */
export function kitAddedOverlays(_options: BlocksKitOptions): Record<Added, ComponentConfig> {
  return {}
}
