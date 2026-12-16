import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import BlocksFooterFrame from '../src/components/blocks-theme/blocks-footer-frame'
import BlocksSectionFrame from '../src/components/blocks-theme/blocks-section-frame'
import type { SectionGroupProps } from '../src/components/blocks-theme/blocks-theme-styles'
import { SECTION_GROUP_DEFAULTS } from '../src/sections/blocks-theme-fields'

const content = () => null
const layout = SECTION_GROUP_DEFAULTS as object as SectionGroupProps

describe('Custom CSS on a Blocks section', () => {
  it('styles the section it is on, and leaves one without it as it was', () => {
    const css = 'h2 { color: red; }'
    const section = renderToStaticMarkup(
      <BlocksSectionFrame slot="x" content={content} customCss={css} {...layout} />,
    )
    expect(section).toMatch(/class="[^"]*(section-css-\w+)".*<style>\.\1\{h2 \{ color: red; \}\}/)
    const footer = renderToStaticMarkup(
      <BlocksFooterFrame content={content} customCss={css} {...layout} />,
    )
    expect(footer).toMatch(/class="[^"]*(section-css-\w+)".*<style>\.\1/)
    const plain = renderToStaticMarkup(
      <BlocksSectionFrame slot="x" content={content} {...layout} />,
    )
    expect(plain).not.toContain('<style')
    expect(plain).not.toContain('section-css')
  })
})
