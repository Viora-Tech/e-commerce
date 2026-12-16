import { blocksArticleContent as copy } from '../../data/blocks-theme-article'
import type { BlocksArticleView } from '../../types'
import { ARTICLE, ARTICLE_RATIO } from './blocks-article-styles'
import BlocksCardHint from './blocks-card-hint'

type BlocksArticleImageProps = {
  view: BlocksArticleView | undefined
  ratio: string
  editing: boolean
}

/** The post's featured image; a post without one draws nothing (the editor says so). */
export default function BlocksArticleImage({ view, ratio, editing }: BlocksArticleImageProps) {
  // Early returns
  if (!view?.imageUrl)
    return editing ? <BlocksCardHint text={view ? copy.hints.noImage : copy.hints.noPost} /> : null

  return (
    <img
      src={view.imageUrl}
      alt={view.imageAlt ?? ''}
      className={`${ARTICLE.image} ${ARTICLE_RATIO[ratio] ?? ARTICLE_RATIO.wide}`}
    />
  )
}
