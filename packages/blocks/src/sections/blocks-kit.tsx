import type { ComponentConfig } from '@puckeditor/core'
import KitCountdown, { type KitCountdownProps } from '../components/blocks-kit/kit-countdown'
import KitVideo, { type KitVideoProps } from '../components/blocks-kit/kit-video'
import { blocksKitContent as copy } from '../data/blocks-kit'
import {
  type BLOCKS_KIT_SECTIONS,
  type BlocksKitSection,
  C,
  image,
  kf,
  kitBlock,
  L,
  num,
  segments,
  text,
  yesNo,
} from './blocks-kit-fields'

/**
 * SOURCE OF TRUTH KEYWORDS: Blocks kit, KitVideo, KitCountdown, shared blocks for converted themes
 * WHAT:  Blocks that sit in any Blocks theme group beside Heading, Text and Button: video,
 *        countdown (and, as the conversion goes on, carousel, marquee, tabs, accordion, product
 *        loop, reviews, stats, forms and popups). Each reads only the Blocks tokens, so a theme's
 *        tokens (Waimers' among them) restyle them with everything else.
 * WHY:   The Waimers theme is being rebuilt from groups and blocks (docs/handoff/changes/
 *        2026-12-13-waimers-native-conversion.md); these are the pieces the Blocks theme itself
 *        does not have yet, generic so any store can use them.
 * WHERE: `../puck-config.tsx` registers them; groups allow them through `BLOCKS_IN_GROUPS`; the
 *        `blocks` theme pack offers them (`../section-categories.ts`).
 */

export { BLOCKS_KIT_SECTIONS, type BlocksKitSection } from './blocks-kit-fields'
export type BlocksKitProps = Record<BlocksKitSection, Record<string, unknown>>

export function blocksKitSections(): Record<BlocksKitSection, ComponentConfig> {
  return {
    KitVideo: kitBlock(
      'KitVideo',
      {
        src: C(text(kf.videoUrl)),
        mobileSrc: C(text(kf.mobileVideoUrl)),
        poster: C(image(kf.poster)),
        fit: L(
          segments(kf.fit, [
            ['cover', kf.cover],
            ['contain', kf.contain],
          ]),
        ),
        ratio: L(
          segments(kf.ratio, [
            ['16/9', '16:9'],
            ['4/5', '4:5'],
            ['1/1', '1:1'],
            ['natural', kf.natural],
            ['fill', kf.fill],
          ]),
        ),
        autoplay: C(yesNo(kf.autoplay)),
        controls: C(yesNo(kf.controls)),
        priority: C(yesNo(kf.priority)),
      },
      {
        src: '',
        mobileSrc: '',
        poster: { url: '', alt: '' },
        fit: 'cover',
        ratio: '16/9',
        autoplay: true,
        controls: false,
        priority: false,
      },
      (p) => <KitVideo {...(p as unknown as KitVideoProps)} />,
    ),

    KitCountdown: kitBlock(
      'KitCountdown',
      {
        mode: C(
          segments(kf.mode, [
            ['daily', kf.daily],
            ['deadline', kf.deadline],
          ]),
        ),
        deadline: C({ ...text(kf.deadlineAt), visibleIf: { field: 'mode', is: 'deadline' } }),
        cutoffHour: C({ ...num(kf.cutoffHour, 0, 23), visibleIf: { field: 'mode', is: 'daily' } }),
        offsetMinutes: C({
          ...num(kf.offsetMinutes, -720, 840),
          visibleIf: { field: 'mode', is: 'daily' },
        }),
        before: C(text(kf.before)),
        after: C(text(kf.after)),
        look: L(
          segments(kf.look, [
            ['text', kf.text],
            ['boxes', kf.boxes],
          ]),
        ),
      },
      {
        mode: 'daily',
        deadline: '',
        cutoffHour: 12,
        offsetMinutes: 330,
        before: copy.countdown.before,
        after: copy.countdown.after,
        look: 'text',
      },
      (p) => <KitCountdown {...(p as unknown as KitCountdownProps)} />,
    ),
  } satisfies Record<(typeof BLOCKS_KIT_SECTIONS)[number], ComponentConfig>
}
