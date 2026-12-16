import { asSlot } from '../../slot-types'

export type KitTabProps = {
  id?: string | undefined
  /** The label on the tab's button. */
  label: string
  content: unknown
  /** Space between the tab's blocks, px. */
  gap?: number | undefined
}

/** One tab of a Tabs group: its blocks, shown while its button is chosen. */
export default function KitTab({ id, label, content, gap = 16 }: KitTabProps) {
  // Render logic
  const Content = asSlot(content)
  const spacing = gap === 16 ? {} : { style: { gap: `${gap / 16}rem` } }

  return (
    <div data-block-id={id} role="tabpanel" aria-label={label}>
      <Content className="flex flex-col gap-4" {...spacing} minEmptyHeight={64} />
    </div>
  )
}
