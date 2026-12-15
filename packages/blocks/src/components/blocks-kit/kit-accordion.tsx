import { asSlot } from '../../slot-types'

export type KitAccordionProps = {
  id?: string | undefined
  /** The rows: one Accordion row block each. */
  content: unknown
}

/** An accordion group: its rows stacked with a line between them (FAQs, spec groups). */
export default function KitAccordion({ id, content }: KitAccordionProps) {
  // Render logic
  const Content = asSlot(content)

  return (
    <div data-block-id={id}>
      <Content
        className="flex flex-col divide-y divide-(--border) border-y border-(--border)"
        minEmptyHeight={64}
      />
    </div>
  )
}
