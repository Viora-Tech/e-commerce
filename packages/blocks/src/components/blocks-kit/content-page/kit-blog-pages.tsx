import type { BlocksBlogView } from '../../../types'
import BlocksBrowsePages from '../../blocks-theme/blocks-browse-pages'

type KitBlogPagesProps = { blog: BlocksBlogView }

/** Page numbers under a blog's posts, its tag kept; nothing on a blog of one page. */
export default function KitBlogPages({ blog }: KitBlogPagesProps) {
  // Render logic
  const query = blog.tag ? `tag=${encodeURIComponent(blog.tag)}&` : ''
  const view = {
    page: blog.page,
    pages: blog.pages,
    pageHref: `${blog.path}?${query}page={page}`,
  }

  return <BlocksBrowsePages view={view} look="squares" />
}
