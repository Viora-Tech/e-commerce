import { blocksArticleContent as copy } from '../../data/blocks-theme-article'
import type { BlocksArticleView } from '../../types'
import { ARTICLE } from './blocks-article-styles'
import BlocksCardHint from './blocks-card-hint'

type BlocksArticleMetaProps = {
  view: BlocksArticleView | undefined
  showDate: boolean
  showAuthor: boolean
  showReadingTime: boolean
  /** `tag`: the post's first tag as a chip in front, all in small print. */
  look?: 'plain' | 'tag' | undefined
  editing: boolean
}

/** When the post was published and who wrote it, with how long it takes to read when asked. */
export default function BlocksArticleMeta({
  view,
  showDate,
  showAuthor,
  showReadingTime,
  look,
  editing,
}: BlocksArticleMetaProps) {
  // Early returns
  if (!view) return editing ? <BlocksCardHint text={copy.hints.noPost} /> : null

  // Render logic
  const parts = [
    showDate ? (
      <time key="date" dateTime={view.publishedAt}>
        {view.dateLabel}
      </time>
    ) : null,
    showAuthor && view.author ? <span key="author">{copy.ui.by(view.author)}</span> : null,
    showReadingTime ? <span key="time">{view.readingTime}</span> : null,
  ].filter((part) => part !== null)
  const tag = look === 'tag' ? view.tags?.[0] : undefined
  if (parts.length === 0 && !tag) return null

  return (
    <p className={`m-0 ${ARTICLE.meta} ${look === 'tag' ? 'text-xs!' : ''}`}>
      {tag ? <span className={ARTICLE.tag}>{tag}</span> : null}
      {parts.flatMap((part, i) =>
        i === 0
          ? [part]
          : [
              <span key={`dot-${part.key}`} aria-hidden="true">
                ·
              </span>,
              part,
            ],
      )}
    </p>
  )
}
