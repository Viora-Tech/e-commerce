import type { ComponentConfig } from '@puckeditor/core'
import KitSection, { type KitSectionProps } from '../components/blocks-kit/kit-section'
import { schemeField } from '../components/blocks-kit/scheme'
import { C, image, kf, kitBlock, L, num, segments, yesNo } from './blocks-kit-fields'
import { inSection, S, SECTION_GROUP_DEFAULTS, sectionGroupShape } from './blocks-theme-fields'

/** The kit's page section: a blank section group on a colour scheme (`KitSection`). */
export function blocksKitSection() {
  const shape = sectionGroupShape()
  return {
    KitSection: kitBlock(
      'KitSection',
      {
        ...shape.fields,
        scheme: inSection(S.content, schemeField()),
        backdrop: C(image(kf.backdrop)),
        wash: C(num(kf.wash, 0, 90)),
        minHeight: L(
          segments(kf.minHeight, [
            ['none', kf.fitContent],
            ['half', kf.halfScreen],
            ['screen', kf.fullScreen],
          ]),
        ),
        lines: L(yesNo(kf.lines)),
        ...shape.after,
      },
      {
        content: [],
        ...SECTION_GROUP_DEFAULTS,
        scheme: '',
        backdrop: { url: '', alt: '' },
        wash: 0,
        minHeight: 'none',
        lines: false,
      },
      (p) => <KitSection {...(p as unknown as KitSectionProps)} />,
    ),
  } satisfies Record<string, ComponentConfig>
}
