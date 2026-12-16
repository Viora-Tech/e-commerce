import { parseRichText, RichTextRenderer } from '@commerce/richtext'
import { blocksArticleContent as copy } from '../../data/blocks-theme-article'
import type { BlocksArticleView } from '../../types'
import { ARTICLE } from './blocks-article-styles'
import BlocksCardHint from './blocks-card-hint'

type BlocksArticleBodyProps = { view: BlocksArticleView | undefined; editing: boolean }

/** The post itself, as written in Content › Blog posts. */
export default function BlocksArticleBody({ view, editing }: BlocksArticleBodyProps) {
  // Early returns
  if (!view) return editing ? <BlocksCardHint text={copy.hints.noPost} /> : null
  if (!view.body) return null

  return <RichTextRenderer data={parseRichText(view.body)} className={ARTICLE.body} />
}
