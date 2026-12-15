import { asSlot, safeHref } from '../../slot-types'
import { type GroupLayoutProps, groupLayout } from './blocks-theme-styles'

export type BlocksGroupProps = GroupLayoutProps & {
  id?: string | undefined
  /** The slot holding the group's blocks (a render function at render time). */
  content: unknown
  /** Block link: the whole group opens this page. */
  link?: string | undefined
  /** What is behind shows through its background, blurred. */
  frosted?: boolean | undefined
  /** Keeps its own width in a row that runs out of room. */
  keepWidth?: boolean | undefined
}

const FROSTED = 'backdrop-blur-lg backdrop-saturate-150'

/**
 * A Blocks theme group: a flex row or column of any blocks and groups, nestable to any depth
 * (Shopify Horizon's group block). The canvas finds it by `data-block-id`.
 */
export default function BlocksGroup({
  id,
  content,
  link,
  frosted,
  keepWidth,
  ...layout
}: BlocksGroupProps) {
  // Render logic
  const Content = asSlot(content)
  const { box: place, inner } = groupLayout(layout)
  const extra = `${frosted ? ` ${FROSTED}` : ''}${keepWidth ? ' shrink-0' : ''}`
  const box = extra ? { ...place, className: `${place.className}${extra}` } : place
  const href = safeHref(link)
  const body = <Content className={inner.className} style={inner.style} minEmptyHeight={48} />

  return href ? (
    <a
      href={href}
      data-block-id={id}
      data-slot="group"
      className={`block text-inherit no-underline ${box.className}`}
      style={box.style}
    >
      {body}
    </a>
  ) : (
    <div data-block-id={id} data-slot="group" className={box.className} style={box.style}>
      {body}
    </div>
  )
}
