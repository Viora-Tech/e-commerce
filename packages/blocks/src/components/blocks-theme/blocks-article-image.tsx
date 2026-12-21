import { blocksArticleContent as copy } from '../../data/blocks-theme-article'
import type { BlocksArticleView } from '../../types'
import Picture from '../picture'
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
    <Picture
      image={{ url: view.imageUrl, alt: null, variants: view.imageVariants }}
      alt={view.imageAlt ?? ''}
      fill
      loading="eager"
      sizes="(min-width: 80rem) 80rem, 100vw"
      className={`${ARTICLE.image} ${ARTICLE_RATIO[ratio] ?? ARTICLE_RATIO.wide}`}
    />
  )
}
