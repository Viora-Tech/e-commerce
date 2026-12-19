import { blocksArticleContent as copy } from '../../data/blocks-theme-article'
import type { BlocksArticleView } from '../../types'
import BlocksCardHint from './blocks-card-hint'
import { headingType } from './blocks-look-styles'
import { TITLE_SIZE } from './blocks-pdp-styles'
import { BK } from './blocks-theme-styles'

type BlocksArticleTitleProps = {
  view: BlocksArticleView | undefined
  blockId?: string | undefined
  size?: 'small' | 'medium' | 'large' | undefined
  /** `tight`: as big and tight as a page's own title. */
  look?: 'plain' | 'tight' | undefined
  editing: boolean
}

/** The post's title, the page's one main heading. */
export default function BlocksArticleTitle({
  view,
  blockId,
  size = 'large',
  look,
  editing,
}: BlocksArticleTitleProps) {
  // Early returns
  if (!view) return editing ? <BlocksCardHint text={copy.hints.noPost} /> : null

  return (
    <h1
      data-block-id={blockId}
      className={
        look === 'tight'
          ? `${headingType('h1', 'tight')} wrap-anywhere`
          : `${BK.heading} ${TITLE_SIZE[size] ?? TITLE_SIZE.large} leading-tight text-balance`
      }
    >
      {view.title}
    </h1>
  )
}
