import type { ComponentConfig } from '@puckeditor/core'
import KitAccordion, { type KitAccordionProps } from '../components/blocks-kit/kit-accordion'
import KitAccordionItem, {
  type KitAccordionItemProps,
} from '../components/blocks-kit/kit-accordion-item'
import KitCarousel, { type KitCarouselProps } from '../components/blocks-kit/kit-carousel'
import KitMarquee, { type KitMarqueeProps } from '../components/blocks-kit/kit-marquee'
import KitSlideNumber from '../components/blocks-kit/kit-slide-number'
import KitTab, { type KitTabProps } from '../components/blocks-kit/kit-tab'
import KitTabs, { type KitTabsProps } from '../components/blocks-kit/kit-tabs'
import KitTabsHeading from '../components/blocks-kit/kit-tabs-heading'
import { blocksKitContent as copy } from '../data/blocks-kit'
import { faqSettingsContent as faq } from '../data/faq-settings'
import { C, kf, kitBlock, L, num, segments, text, yesNo } from './blocks-kit-fields'
import type { BlocksKitChild, BlocksKitSection } from './blocks-kit-types'
import { BLOCKS_IN_GROUPS } from './blocks-theme-fields'
import { faqIconField, multiOpenField, openFirstField } from './faq-fields'

/** A slot that takes `allow` (every block and group by default). */
const slotOf = (allow: readonly string[] = BLOCKS_IN_GROUPS) =>
  C({ type: 'slot', label: kf.content, allow: [...allow] })

type Child = { props?: { label?: unknown; open?: unknown } }

/** An accordion's props with its first row open ("Open the first item"), or shut once turned off. */
function withFirstOpen<P extends Record<string, unknown>>(props: P, changed: boolean): P {
  const rows = Array.isArray(props.content) ? (props.content as Child[]) : []
  const [first, ...rest] = rows
  const open = props.openFirst === true
  if (!first || (first.props?.open === true) === open || !(open || changed)) return props
  return { ...props, content: [{ ...first, props: { ...first.props, open } }, ...rest] }
}

/**
 * The kit's container blocks: Carousel and Marquee (any blocks or groups, side by side), Tabs
 * (Tab blocks only) and Accordion (Accordion rows only). Each child holds any blocks.
 */
type GroupType = Extract<
  BlocksKitSection | BlocksKitChild,
  | 'KitCarousel'
  | 'KitMarquee'
  | 'KitTabs'
  | 'KitTabsHeading'
  | 'KitSlideNumber'
  | 'KitTab'
  | 'KitAccordion'
  | 'KitAccordionItem'
>

export function blocksKitGroups(): Record<GroupType, ComponentConfig> {
  return {
    KitCarousel: kitBlock(
      'KitCarousel',
      {
        content: slotOf(),
        perView: L(num(kf.perView, 1, 6)),
        perViewPhone: L(num(kf.perViewPhone, 1, 3)),
        gap: L(num(kf.gap, 0, 96)),
        autoplay: C(yesNo(kf.autoplay)),
        interval: C({ ...num(kf.interval, 2, 30), visibleIf: { field: 'autoplay', is: true } }),
        arrows: L(yesNo(kf.arrows)),
        dots: L(yesNo(kf.dots)),
        controls: L(
          segments(kf.controlsPlace, [
            ['over', kf.overSlides],
            ['below', kf.underSlides],
            ['film', kf.onFilm],
          ]),
        ),
        screen: L({ ...yesNo(kf.fillScreen), visibleIf: { field: 'controls', is: 'film' } }),
        scrollCue: C({ ...text(kf.scrollCue), visibleIf: { field: 'controls', is: 'film' } }),
      },
      {
        content: [],
        perView: 3,
        perViewPhone: 1,
        gap: 16,
        autoplay: false,
        interval: 6,
        arrows: true,
        dots: false,
        controls: 'over',
        screen: false,
        scrollCue: '',
      },
      (p, meta) => <KitCarousel {...(p as unknown as KitCarouselProps)} load={meta?.loadLater} />,
    ),

    KitMarquee: kitBlock(
      'KitMarquee',
      {
        content: slotOf(),
        speed: C(num(kf.speed, 4, 240)),
        reverse: C(yesNo(kf.reverse)),
        pauseOnHover: C(yesNo(kf.pauseOnHover)),
        gap: L(num(kf.gap, 0, 96)),
        // Added later with no default: a marquee saved before them draws the same.
        softEdges: L(yesNo(kf.softEdges)),
        followScroll: C(yesNo(kf.followScroll)),
        separator: L(
          segments(kf.separator, [
            ['none', kf.none],
            ['star', kf.star],
          ]),
        ),
      },
      { content: [], speed: 40, reverse: false, pauseOnHover: true, gap: 32 },
      (p) => <KitMarquee {...(p as unknown as KitMarqueeProps)} />,
    ),

    KitTabs: kitBlock(
      'KitTabs',
      {
        content: slotOf(['KitTab']),
        alignment: L(
          segments(kf.alignment, [
            ['left', kf.left],
            ['center', kf.center],
          ]),
        ),
        look: L(
          segments(kf.look, [
            ['pills', kf.pills],
            ['underline', kf.underline],
            ['outline', kf.outlined],
          ]),
        ),
        gap: L(num(kf.gap, 0, 96)),
        enter: L(yesNo(kf.enter)),
      },
      {
        content: [
          { type: 'KitTab', props: { label: copy.tab(1), content: [] } },
          { type: 'KitTab', props: { label: copy.tab(2), content: [] } },
        ],
        alignment: 'center',
        look: 'pills',
        gap: 24,
        enter: false,
      },
      (p, meta) => <KitTabs {...(p as unknown as KitTabsProps)} load={meta?.loadLater} />,
      {
        // The buttons' labels come from the Tab blocks (in the editor and on save).
        resolveData: ({ props }) => ({
          props: {
            ...props,
            labels: (Array.isArray(props.content) ? (props.content as Child[]) : []).map((c, i) =>
              typeof c.props?.label === 'string' && c.props.label ? c.props.label : copy.tab(i + 1),
            ),
          },
        }),
      },
    ),

    KitTab: kitBlock(
      'KitTab',
      { label: C(text(kf.label)), content: slotOf(), gap: L(num(kf.gap, 0, 96)) },
      { label: copy.tab(1), content: [], gap: 16 },
      (p) => <KitTab {...(p as unknown as KitTabProps)} />,
    ),

    KitTabsHeading: kitBlock(
      'KitTabsHeading',
      { text: C(text(kf.text)) },
      { text: copy.tabsHeading },
      (p) => <KitTabsHeading text={(p.text as string) ?? ''} id={p.id as string} />,
    ),

    KitSlideNumber: kitBlock('KitSlideNumber', {}, {}, (p) => (
      <KitSlideNumber id={p.id as string} />
    )),

    KitAccordion: kitBlock(
      'KitAccordion',
      {
        content: { ...slotOf(['KitAccordionItem']), addLabel: faq.addRow },
        // Added later with no defaults: an accordion saved before them draws the same.
        openFirst: C(openFirstField()),
        multiOpen: C(multiOpenField(true)),
        icon: L(faqIconField('plus')),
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
