import { blocksArticleContent as copy } from '../../data/blocks-theme-article'
import type { CardArticle } from '../../types'
import Picture from '../picture'
import { POST } from './blocks-article-styles'
import BlocksCardHint from './blocks-card-hint'
import { GRID_COLUMNS, GRID_PHONE } from './blocks-commerce-styles'
import { BK } from './blocks-theme-styles'

type BlocksPostGridProps = {
  posts: CardArticle[]
  columns: number
  phoneColumns: number
  showPictures: boolean
  showDates: boolean
  editing: boolean
}

/** Blog posts as cards: picture, date and title, each one link. */
export default function BlocksPostGrid({
  posts,
  columns,
  phoneColumns,
  showPictures,
  showDates,
  editing,
}: BlocksPostGridProps) {
  // Early returns
  if (posts.length === 0) return editing ? <BlocksCardHint text={copy.hints.noPosts} /> : null

  // Render logic
  // A blog that uses no pictures gets plain cards, not a row of empty boxes.
  const pictures = showPictures && posts.some((post) => post.imageUrl)

  return (
    <div
      className={`${POST.grid} ${GRID_PHONE[phoneColumns] ?? GRID_PHONE[1]} ${GRID_COLUMNS[columns] ?? GRID_COLUMNS[3]}`}
      data-slot="post-grid"
    >
      {posts.map((post) => (
        <a key={post.id} href={post.href} className={POST.card}>
          {pictures ? (
            post.imageUrl ? (
              <Picture
                image={{ url: post.imageUrl, alt: null, variants: post.imageVariants }}
                alt=""
                fill
                sizes={columns === 1 ? '100vw' : '(min-width: 48rem) 50vw, 100vw'}
                className={POST.picture}
              />
            ) : (
              <span aria-hidden className={POST.picture} />
            )
          ) : null}
          <span className="flex flex-col gap-1">
            {showDates ? (
              <time dateTime={post.publishedAt} className={`text-sm ${BK.muted}`}>
                {post.dateLabel}
              </time>
            ) : null}
            <h3 className={`${BK.heading} ${POST.title}`}>{post.title}</h3>
          </span>
        </a>
      ))}
    </div>
  )
}
