/**
 * Field helpers for the Blocks kit (`./blocks-kit.tsx`): the same panel sections as the Blocks
 * theme's blocks (Content, Layout …, from `./blocks-theme-fields`), and `kitBlock`, which gives
 * a kit block its label. Kept apart from the Blocks theme's own helpers so the two can grow
 * without touching each other's files. Pure.
 */
import type { ComponentConfig, Fields } from '@puckeditor/core'
import { blocksKitContent as copy } from '../data/blocks-kit'
import type { BlocksKitSection } from './blocks-kit-types'
import { inSection, S } from './blocks-theme-fields'

export { BLOCKS_KIT_SECTIONS, type BlocksKitSection } from './blocks-kit-types'

export const kf = copy.fields

export const C = (field: object) => inSection(S.content, field)
export const L = (field: object) => inSection(S.layout, field)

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

type Render = (props: Record<string, unknown>) => React.ReactNode

/** A kit block's config: its label, fields and defaults; the render draws `data-block-id`. */
export const kitBlock = (
  type: BlocksKitSection,
  fields: Record<string, unknown>,
  defaultProps: Record<string, unknown>,
  render: Render,
  extra: Partial<ComponentConfig> = {},
): ComponentConfig =>
  ({
    label: copy.labels[type] ?? type,
    fields: fields as Fields,
    defaultProps,
    render,
    ...extra,
  }) as ComponentConfig
