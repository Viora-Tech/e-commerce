import { asSlot } from '../../slot-types'

export type KitTabProps = {
  id?: string | undefined
  /** The label on the tab's button. */
  label: string
  content: unknown
}

/** One tab of a Tabs group: its blocks, shown while its button is chosen. */
export default function KitTab({ id, label, content }: KitTabProps) {
  // Render logic
  const Content = asSlot(content)

  return (
    <div data-block-id={id} role="tabpanel" aria-label={label}>
      <Content className="flex flex-col gap-4" minEmptyHeight={64} />
    </div>
  )
}
