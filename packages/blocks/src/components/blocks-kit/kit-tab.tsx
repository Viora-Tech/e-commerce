import { KitTabRow } from '@commerce/blocks/parts'
import { asSlot } from '../../slot-types'

export type KitTabProps = {
  id?: string | undefined
  /** The label on the tab's button. */
  label: string
  content: unknown
  /** Space between the tab's blocks, px. */
  gap?: number | undefined
  /** Set by a Tabs group whose tabs are rows on a phone: this one starts open or closed. */
  row?: 'open' | 'closed' | undefined
}

/** One tab of a Tabs group: its blocks, shown while its button is chosen. */
export default function KitTab({ id, label, content, gap = 16, row }: KitTabProps) {
  // Render logic
  const Content = asSlot(content)
  const spacing = gap === 16 ? {} : { style: { gap: `${gap / 16}rem` } }

  const body = <Content className="flex flex-col gap-4" {...spacing} minEmptyHeight={64} />

  return row ? (
    <KitTabRow id={id} label={label} first={row === 'open'}>
      {body}
    </KitTabRow>
  ) : (
    <div data-block-id={id} role="tabpanel" aria-label={label}>
      {body}
    </div>
  )
}
