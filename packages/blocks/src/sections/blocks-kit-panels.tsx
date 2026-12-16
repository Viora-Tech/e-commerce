import type { ComponentConfig } from '@puckeditor/core'
import KitPanel, { type KitPanelProps } from '../components/blocks-kit/kit-panel'
import KitPanels, { type KitPanelsProps } from '../components/blocks-kit/kit-panels'
import { C, image, kf, kitBlock, L, num, segments, text, yesNo } from './blocks-kit-fields'
import { BLOCKS_IN_GROUPS } from './blocks-theme-fields'

const slotOf = (allow: readonly string[]) =>
  C({ type: 'slot', label: kf.content, allow: [...allow] })

/** A new panel: its picture, a line on top, the heading and a "Shop" line at the bottom. */
const PANEL_DEFAULTS = {
  content: [],
  image: { url: '', alt: '' },
  link: '',
  shade: true,
  justify: 'between',
  padding: 24,
  gap: 8,
}

/**
 * Expanding panels (a row of tall panels, the pointed one opens wide) and its Panel blocks. Each
 * Panel holds any blocks; the row decides which panel is open (pure CSS, `kit-panels-styles.ts`).
 */
export function blocksKitPanels() {
  return {
    KitPanels: kitBlock(
      'KitPanels',
      {
        content: slotOf(['KitPanel']),
        minHeight: L(num(kf.panelsMin, 160, 1600)),
        maxHeight: L(num(kf.panelsMax, 160, 1600)),
        phoneHeight: L(num(kf.panelsPhone, 80, 800)),
        gap: L(num(kf.gap, 0, 96)),
        grow: L(num(kf.panelsGrow, 1, 8)),
        // Added later with no default: panels saved before it draw the same.
        big: L(yesNo(kf.panelsBig)),
      },
      {
        content: [
          { type: 'KitPanel', props: { ...PANEL_DEFAULTS, content: [] } },
          { type: 'KitPanel', props: { ...PANEL_DEFAULTS, content: [] } },
          { type: 'KitPanel', props: { ...PANEL_DEFAULTS, content: [] } },
        ],
        minHeight: 520,
        maxHeight: 680,
        phoneHeight: 170,
        gap: 12,
        grow: 3.2,
      },
      (p) => <KitPanels {...(p as unknown as KitPanelsProps)} />,
    ),

    KitPanel: kitBlock(
      'KitPanel',
      {
        content: slotOf(BLOCKS_IN_GROUPS),
        image: C(image(kf.picture)),
        link: C(text(kf.link)),
        shade: C(yesNo(kf.shade)),
        justify: L(
          segments(kf.blocksSit, [
            ['end', kf.atBottom],
            ['between', kf.spread],
          ]),
        ),
        padding: L(num(kf.padding, 0, 96)),
        gap: L(num(kf.gap, 0, 96)),
      },
      PANEL_DEFAULTS,
      (p) => <KitPanel {...(p as unknown as KitPanelProps)} />,
    ),
  } satisfies Record<string, ComponentConfig>
}
