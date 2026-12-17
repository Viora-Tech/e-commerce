import { kitPagesContent as copy } from '../../../data/kit-added/pages'
import type { BlocksArticleView } from '../../../types'
import Icon from '../../icon'
import { POST_PAGE } from './content-page-styles'

type KitArticleBackProps = { post: BlocksArticleView }

/** The way back to the blog the open post is in. */
export default function KitArticleBack({ post }: KitArticleBackProps) {
  return (
    <a href={post.blogPath ?? `/blogs/${post.blogHandle}`} className={POST_PAGE.back}>
      <Icon name="arrow-right" size={14} />
      {copy.ui.backTo(post.blogTitle ?? copy.ui.allPosts)}
    </a>
  )
}
