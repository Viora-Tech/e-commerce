import { asSlot, safeHref } from '../../slot-types'
import { type GroupLayoutProps, groupLayout } from './blocks-theme-styles'

export type BlocksGroupProps = GroupLayoutProps & {
  id?: string | undefined
  /** The slot holding the group's blocks (a render function at render time). */
  content: unknown
  /** Block link: the whole group opens this page. */
  link?: string | undefined
}

/**
 * A Blocks theme group: a flex row or column of any blocks and groups, nestable to any depth
 * (Shopify Horizon's group block). The canvas finds it by `data-block-id`.
 */
export default function BlocksGroup({ id, content, link, ...layout }: BlocksGroupProps) {
  // Render logic
  const Content = asSlot(content)
  const { box, inner } = groupLayout(layout)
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
