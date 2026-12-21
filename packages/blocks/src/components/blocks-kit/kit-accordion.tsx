import { KitAccordionRows } from '@commerce/blocks/parts'
import type { FaqIcon } from '../../sections/faq-fields'
import { asSlot } from '../../slot-types'
import { ACCORDION } from './accordion-styles'

export type KitAccordionProps = {
  id?: string | undefined
  /** The rows: one Accordion row block each. */
  content: unknown
  /** Off: opening a row closes the open one. */
  multiOpen?: boolean | undefined
  icon?: FaqIcon | undefined
  /** `numbered`: 01, 02 … before each row and a round button that fills when it is open. */
  look?: 'plain' | 'numbered' | undefined
  editing?: boolean | undefined
}

/** An accordion group: its rows stacked with a line between them (FAQs, spec groups). */
export default function KitAccordion({
  id,
  content,
  multiOpen = true,
  icon = 'plus',
  look,
  editing,
}: KitAccordionProps) {
  // Render logic
  const Content = asSlot(content)

  return (
    <KitAccordionRows blockId={id} single={!multiOpen && !editing}>
      <Content
        className={
          look === 'numbered'
            ? ACCORDION.numbered
            : `flex flex-col divide-y divide-(--border) border-y border-(--border)${icon === 'chevron' ? ' [&>*]:[--acc-plus:none] [&>*]:[--acc-chevron:inline-flex]' : ''}`
        }
        minEmptyHeight={64}
      />
    </KitAccordionRows>
  )
}
