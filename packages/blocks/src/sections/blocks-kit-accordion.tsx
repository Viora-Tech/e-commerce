import type { ComponentConfig } from '@puckeditor/core'
import KitAccordion, { type KitAccordionProps } from '../components/blocks-kit/kit-accordion'
import KitAccordionItem, {
  type KitAccordionItemProps,
} from '../components/blocks-kit/kit-accordion-item'
import { blocksKitContent as copy } from '../data/blocks-kit'
import { faqSettingsContent as faq } from '../data/faq-settings'
import { C, kf, kitBlock, L, segments, slotOf, text, yesNo } from './blocks-kit-fields'
import { faqIconField, multiOpenField, openFirstField } from './faq-fields'

type Child = { props?: { open?: unknown } }

/** An accordion's props with its first row open ("Open the first item"), or shut once turned off. */
function withFirstOpen<P extends Record<string, unknown>>(props: P, changed: boolean): P {
  const rows = Array.isArray(props.content) ? (props.content as Child[]) : []
  const [first, ...rest] = rows
  const open = props.openFirst === true
  if (!first || (first.props?.open === true) === open || !(open || changed)) return props
  return { ...props, content: [{ ...first, props: { ...first.props, open } }, ...rest] }
}

/** The kit's Accordion (Accordion rows only, each holding any blocks). */
export function blocksKitAccordion(): Record<'KitAccordion' | 'KitAccordionItem', ComponentConfig> {
  return {
    KitAccordion: kitBlock(
      'KitAccordion',
      {
        content: { ...slotOf(['KitAccordionItem']), addLabel: faq.addRow },
        // Added later with no defaults: an accordion saved before them draws the same.
        openFirst: C(openFirstField()),
        multiOpen: C(multiOpenField(true)),
        icon: L(faqIconField('plus')),
        look: L(
          segments(kf.look, [
            ['plain', kf.accordionPlain],
            ['numbered', kf.accordionNumbered],
          ]),
        ),
      },
      {
        content: [
          { type: 'KitAccordionItem', props: { title: copy.row, open: false, content: [] } },
          { type: 'KitAccordionItem', props: { title: copy.row, open: false, content: [] } },
        ],
      },
      (p) => <KitAccordion {...(p as unknown as KitAccordionProps)} />,
      {
        // A row opens by its own switch, so this one sets the first row's (in the editor and on
        // save) and shoppers get the page with it open.
        resolveData: ({ props }, { changed }) => ({
          props: withFirstOpen(props, changed.openFirst === true),
        }),
      },
    ),

    KitAccordionItem: kitBlock(
      'KitAccordionItem',
      { title: C(text(kf.title)), open: C(yesNo(kf.open)), content: slotOf() },
      { title: copy.row, open: false, content: [] },
      (p) => <KitAccordionItem {...(p as unknown as KitAccordionItemProps)} />,
    ),
  }
}
