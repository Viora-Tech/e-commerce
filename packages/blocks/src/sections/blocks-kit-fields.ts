/**
 * Field helpers for the Blocks kit (`./blocks-kit.tsx`): the same panel sections as the Blocks
 * theme's blocks (Content, Layout …, from `./blocks-theme-fields`), and `kitBlock`, which gives
 * a kit block its label. Kept apart from the Blocks theme's own helpers so the two can grow
 * without touching each other's files. Pure.
 */
import type { ComponentConfig, Fields } from '@puckeditor/core'
import { blocksKitContent as copy } from '../data/blocks-kit'
import { kitOverlaysContent } from '../data/kit-added/overlays'
import { kitPagesContent } from '../data/kit-added/pages'
import { kitProductContent } from '../data/kit-added/product'
import { kitToolsContent } from '../data/kit-added/tools'
import type { BlocksKitChild, BlocksKitPageSection, BlocksKitSection } from './blocks-kit-types'
import { BLOCKS_IN_GROUPS, inSection, isEditing, type PuckProp, S } from './blocks-theme-fields'
import type { SectionMetadata } from './dynamic'

export {
  BLOCKS_KIT_CHILDREN,
  BLOCKS_KIT_PAGE_SECTIONS,
  BLOCKS_KIT_SECTIONS,
  type BlocksKitChild,
  type BlocksKitPageSection,
  type BlocksKitSection,
} from './blocks-kit-types'

export const kf = copy.fields

const LABELS: Record<string, string> = {
  ...copy.labels,
  ...kitProductContent.labels,
  ...kitOverlaysContent.labels,
  ...kitPagesContent.labels,
  ...kitToolsContent.labels,
}

export const C = (field: object) => inSection(S.content, field)
export const L = (field: object) => inSection(S.layout, field)

/** A slot that takes `allow` (every block and group by default). */
export const slotOf = (allow: readonly string[] = BLOCKS_IN_GROUPS) =>
  C({ type: 'slot', label: kf.content, allow: [...allow] })

export const text = (label: string) => ({ type: 'text', label }) as const
export const num = (label: string, min: number, max: number) =>
  ({ type: 'number', label, min, max }) as const
export const yesNo = (label: string) =>
  ({
    type: 'radio',
    label,
    options: [
      { label: kf.yes, value: true },
      { label: kf.no, value: false },
    ],
  }) as const
export const segments = (label: string, options: [string, string][]) =>
  ({
    type: 'radio',
    label,
    options: options.map(([value, t]) => ({ label: t, value })),
  }) as const
/** An image from Files: the admin draws `{ url, alt }` objects as its image picker. */
export const image = (label: string) =>
  ({
    type: 'object',
    label,
    objectFields: {
      url: { type: 'text', label: 'Image URL' },
      alt: { type: 'text', label: 'Alt text' },
    },
  }) as const

type Render = (
  props: Record<string, unknown> & { editing: boolean },
  metadata: SectionMetadata | undefined,
) => React.ReactNode

/** Every hour of the day as a time ("12:00"), for a cut-off picker. */
export const hours = (label: string) =>
  ({
    type: 'select',
    label,
    options: Array.from({ length: 24 }, (_, h) => ({
      label: `${String(h).padStart(2, '0')}:00`,
      value: h,
    })),
  }) as const

/**
 * A kit block's config: its label, fields and defaults. The render gets `editing` (Puck's canvas
 * or Customize's store frame), so a block can show a sample there instead of nothing.
 */
export const kitBlock = (
  type: BlocksKitSection | BlocksKitChild | BlocksKitPageSection,
  fields: Record<string, unknown>,
  defaultProps: Record<string, unknown>,
  render: Render,
  extra: Partial<ComponentConfig> = {},
): ComponentConfig =>
  ({
    label: LABELS[type] ?? type,
    fields: fields as Fields,
    defaultProps,
    // Puck's `puck` prop stays here: it holds functions and the component map, which a client
    // block (Countdown) cannot take across the server boundary. Slots are drawn by server parts.
    render: ({ puck, ...props }: Record<string, unknown> & { puck?: PuckProp }) =>
      render({ ...props, editing: isEditing(puck) }, puck?.metadata as SectionMetadata | undefined),
    ...extra,
  }) as ComponentConfig
