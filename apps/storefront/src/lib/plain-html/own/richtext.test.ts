import { richTextToHtml } from '@commerce/richtext/html'
import { parseRichText } from '@commerce/richtext'
import { describe, expect, it } from 'vitest'
import { richTextBlockHtml } from './richtext'
import { RICHTEXT_CASES } from './richtext-cases'

describe('richTextBlockHtml', () => {
  it('writes the bytes richTextToHtml writes', () => {
    for (const c of RICHTEXT_CASES) {
      const data = parseRichText(c)
      const want = data?.root?.children?.length ? `<div class="rte text-ink">${richTextToHtml(data)}</div>` : ''
      expect(richTextBlockHtml(c, 'rte text-ink')).toBe(want)
    }
  })
})
