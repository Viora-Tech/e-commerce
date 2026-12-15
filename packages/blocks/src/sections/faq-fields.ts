import { faqSettingsContent as copy } from '../data/faq-settings'
import { inlineRichtext, inlineText } from './inline-fields'

/**
 * SOURCE OF TRUTH KEYWORDS: FAQ settings, open the first item, allow several open, plus or chevron
 * WHAT: the settings every questions list has (Figma "Editor sidebars · Shopify copy", frame 70):
 * the questions, Open the first item, Allow several open and the icon.
 * WHY: FAQ, FAQ accordion, FAQ with contact and the Accordion block read the same. The settings
 * were added later with no defaults: `unset` is what a section saved before them does.
 */

/** Plus turns into a minus when open; the chevron turns over. */
export type FaqIcon = 'plus' | 'chevron'

/** The settings as stored; all optional, for sections saved before them. */
export type FaqSettings = {
  openFirst?: boolean | undefined
  multiOpen?: boolean | undefined
  icon?: FaqIcon | undefined
}

const onOff = (label: string, unset: boolean) =>
  ({
    type: 'radio',
    label,
    unset,
    options: [
      { label: copy.yes, value: true },
      { label: copy.no, value: false },
    ],
  }) as const

export const openFirstField = () => onOff(copy.openFirst, false)
export const multiOpenField = (unset: boolean) => onOff(copy.multiOpen, unset)
export const faqIconField = (unset: FaqIcon) =>
  ({
    type: 'radio',
    label: copy.icon,
    unset,
    options: [
      { label: copy.plus, value: 'plus' },
      { label: copy.chevron, value: 'chevron' },
    ],
  }) as const

/** Open the first item, Allow several open and Icon, in the order the panel shows them. */
export const faqSettings = (unset: { multiOpen: boolean; icon: FaqIcon }) => ({
  openFirst: openFirstField(),
  multiOpen: multiOpenField(unset.multiOpen),
  icon: faqIconField(unset.icon),
})

/** The questions: a row each in Layers, named by its first words. */
export const questionsField = (max?: number) => ({
  type: 'array' as const,
  label: copy.questions,
  addLabel: copy.addQuestion,
  ...(max === undefined ? {} : { max }),
  arrayFields: { question: inlineText(copy.heading), answer: inlineRichtext(copy.answer) },
  defaultItemProps: { question: '', answer: '' },
  getItemSummary: (q: { question?: unknown }) =>
    typeof q.question === 'string' && q.question ? q.question : copy.question,
})
