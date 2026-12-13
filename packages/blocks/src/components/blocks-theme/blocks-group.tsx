import { asSlot } from '../../slot-types'
import { type GroupLayoutProps, groupLayout } from './blocks-theme-styles'

export type BlocksGroupProps = GroupLayoutProps & {
  id?: string | undefined
  /** The slot holding the group's blocks (a render function at render time). */
  content: unknown
}

/**
 * A Blocks theme group: a flex row or column of any blocks and groups, nestable to any depth
 * (Shopify Horizon's group block). The canvas finds it by `data-block-id`.
 */
export default function BlocksGroup({ id, content, ...layout }: BlocksGroupProps) {
  // Render logic
  const Content = asSlot(content)
  const { box, inner } = groupLayout(layout)

  return (
    <div data-block-id={id} data-slot="group" className={box.className} style={box.style}>
      <Content className={inner.className} style={inner.style} minEmptyHeight={48} />
    </div>
  )
}
