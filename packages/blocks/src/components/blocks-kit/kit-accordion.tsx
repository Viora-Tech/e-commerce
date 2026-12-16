import type { FaqIcon } from '../../sections/faq-fields'
import { asSlot } from '../../slot-types'
import KitAccordionRows from './kit-accordion-rows'

export type KitAccordionProps = {
  id?: string | undefined
  /** The rows: one Accordion row block each. */
  content: unknown
  /** Off: opening a row closes the open one. */
  multiOpen?: boolean | undefined
  icon?: FaqIcon | undefined
  editing?: boolean | undefined
}

/** An accordion group: its rows stacked with a line between them (FAQs, spec groups). */
export default function KitAccordion({
  id,
  content,
  multiOpen = true,
  icon = 'plus',
  editing,
}: KitAccordionProps) {
  // Render logic
  const Content = asSlot(content)

  return (
    <KitAccordionRows blockId={id} single={!multiOpen && !editing}>
      <Content
        className={`flex flex-col divide-y divide-(--border) border-y border-(--border)${icon === 'chevron' ? ' [&>*]:[--acc-plus:none] [&>*]:[--acc-chevron:inline-flex]' : ''}`}
        minEmptyHeight={64}
      />
    </KitAccordionRows>
  )
}
