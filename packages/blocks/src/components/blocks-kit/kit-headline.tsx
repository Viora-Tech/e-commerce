import { KitRollingWord } from '@commerce/blocks/parts'
import { headingType } from '../blocks-theme/blocks-look-styles'
import { HEADLINE } from './orbit-styles'

export type KitHeadlineProps = {
  id?: string | undefined
  /** The heading, with the marked word in square brackets. */
  text: string
  /** Words the marked one changes through, with | between them. */
  words: string
  size: 'big' | 'medium'
  /** Big and tight (`tight`, `tightLarge`), in place of the size. */
  look?: string | undefined
}

/** "Find your [match] now" as before, marked and after; no brackets, no mark. */
const partsOf = (text: string) => {
  const found = /^([^[]*)\[([^\]]*)\](.*)$/s.exec(text)
  return found
    ? { before: found[1] ?? '', mark: (found[2] ?? '').trim(), after: found[3] ?? '' }
    : { before: text, mark: '', after: '' }
}

/** A heading with one word marked in the accent colour, which can roll through other words. */
export default function KitHeadline({ id, text, words, size, look }: KitHeadlineProps) {
  // Early returns
  if (!text.trim()) return null

  // Render logic
  const { before, mark, after } = partsOf(text)
  const list = [mark, ...words.split('|').map((w) => w.trim())].filter(Boolean)

  return (
    <h2
      data-block-id={id}
      data-heading-no-mask=""
      className={`${HEADLINE.box} ${look ? headingType('h1', look) : (HEADLINE.size[size] ?? HEADLINE.size.big)}`}
    >
      {before}
      {mark ? (
        <span className={HEADLINE.mark}>
          <KitRollingWord words={list} />
        </span>
      ) : null}
      {after}
    </h2>
  )
}
