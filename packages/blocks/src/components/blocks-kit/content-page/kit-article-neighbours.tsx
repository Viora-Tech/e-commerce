import { kitPagesContent as copy } from '../../../data/kit-added/pages'
import type { BlocksArticleView } from '../../../types'
import { POST_PAGE } from './content-page-styles'

type KitArticleNeighboursProps = { post: BlocksArticleView }

/** The posts published just before and after the open one in the same blog. */
export default function KitArticleNeighbours({ post }: KitArticleNeighboursProps) {
  // Early returns
  if (!post.previous && !post.next) return null

  return (
    <nav className={POST_PAGE.near} aria-label={copy.ui.near}>
      {post.previous ? (
        <a href={post.previous.href} className={POST_PAGE.nearLink}>
          <span className={POST_PAGE.nearLabel}>{copy.ui.older}</span>
          {post.previous.title}
        </a>
      ) : (
        <span className="max-sm:hidden" />
      )}
      {post.next ? (
        <a href={post.next.href} className={`${POST_PAGE.nearLink} text-end`}>
          <span className={POST_PAGE.nearLabel}>{copy.ui.newer}</span>
          {post.next.title}
        </a>
      ) : null}
    </nav>
  )
}
