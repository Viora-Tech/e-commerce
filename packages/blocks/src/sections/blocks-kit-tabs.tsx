import type { ComponentConfig } from '@puckeditor/core'
import KitTab, { type KitTabProps } from '../components/blocks-kit/kit-tab'
import KitTabs, { type KitTabsProps } from '../components/blocks-kit/kit-tabs'
import KitTabsHeading from '../components/blocks-kit/kit-tabs-heading'
import { blocksKitContent as copy } from '../data/blocks-kit'
import { blocksThemeContent } from '../data/blocks-theme'
import { C, kf, kitBlock, L, num, segments, slotOf, text, yesNo } from './blocks-kit-fields'

const tf = blocksThemeContent.fields

type Child = { props?: { label?: unknown } }

/** The kit's Tabs (Tab blocks only, each holding any blocks) and the heading that names the open one. */
export function blocksKitTabs(): Record<'KitTabs' | 'KitTab' | 'KitTabsHeading', ComponentConfig> {
  return {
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
            ['joined', kf.joined],
          ]),
        ),
        // Added later with no default: tabs saved before it stay under their heading.
        beside: L(yesNo(kf.tabsBeside)),
        gap: L(num(kf.gap, 0, 96)),
        enter: L(yesNo(kf.enter)),
        // Added later with no default: tabs saved before it start on the first one.
        openFirst: L({ ...yesNo(kf.openFirst), unset: true }),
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
      {
        text: C(text(kf.text)),
        // Added later with no default: a heading saved before them draws the same.
        look: L(
          segments(tf.headingLook, [
            ['tight', tf.tight],
            ['tightLarge', tf.tightLarge],
          ]),
        ),
        alignment: L(
          segments(kf.alignment, [
            ['left', kf.left],
            ['center', kf.center],
          ]),
        ),
      },
      { text: copy.tabsHeading },
      (p) => (
        <KitTabsHeading
          text={(p.text as string) ?? ''}
          id={p.id as string}
          look={p.look as string | undefined}
          alignment={p.alignment as 'left' | 'center' | undefined}
        />
      ),
    ),
  }
}
