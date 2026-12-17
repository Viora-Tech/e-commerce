import { kitPagesContent as copy } from '../../../data/kit-added/pages'
import type { BlocksArticleView } from '../../../types'
import { POST_PAGE } from './content-page-styles'

type KitArticleTagsProps = { post: BlocksArticleView }

/** The open post's tags, each opening the blog's posts with the same one. */
export default function KitArticleTags({ post }: KitArticleTagsProps) {
  // Render logic
  const tags = post.tags ?? []
  const blog = post.blogPath ?? `/blogs/${post.blogHandle}`

  // Early returns
  if (tags.length === 0) return null

  return (
    <p className={POST_PAGE.tags}>
      <span>{copy.ui.tagged}</span>
      {tags.map((tag) => (
        <a key={tag} href={`${blog}?tag=${encodeURIComponent(tag)}`} className={POST_PAGE.tag}>
          {tag}
        </a>
      ))}
    </p>
  )
}
