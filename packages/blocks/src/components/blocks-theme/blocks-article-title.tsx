import { blocksArticleContent as copy } from '../../data/blocks-theme-article'
import type { BlocksArticleView } from '../../types'
import BlocksCardHint from './blocks-card-hint'
import { TITLE_SIZE } from './blocks-pdp-styles'
import { BK } from './blocks-theme-styles'

type BlocksArticleTitleProps = {
  view: BlocksArticleView | undefined
  blockId?: string | undefined
  size?: 'small' | 'medium' | 'large' | undefined
  editing: boolean
}

/** The post's title, the page's one main heading. */
export default function BlocksArticleTitle({
  view,
  blockId,
  size = 'large',
  editing,
}: BlocksArticleTitleProps) {
  // Early returns
  if (!view) return editing ? <BlocksCardHint text={copy.hints.noPost} /> : null

  return (
    <h1
      data-block-id={blockId}
      className={`${BK.heading} ${TITLE_SIZE[size] ?? TITLE_SIZE.large} leading-tight text-balance`}
    >
      {view.title}
    </h1>
  )
}
