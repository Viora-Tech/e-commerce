import { kitPagesContent as copy } from '../../../data/kit-added/pages'
import type { BlocksBlogView } from '../../../types'
import { BLOG } from './content-page-styles'
import KitBlogPages from './kit-blog-pages'

type KitBlogPostsProps = { blog: BlocksBlogView }

/** This page of a blog's posts as cards, newest first, with page links under them. */
export default function KitBlogPosts({ blog }: KitBlogPostsProps) {
  // Render logic
  return (
    <div data-slot="blog-posts" className="flex w-full flex-col gap-8">
      {blog.schema}
      {blog.posts.length === 0 ? (
        <p className={BLOG.empty}>{blog.tag ? copy.ui.emptyTag(blog.tag) : copy.ui.empty}</p>
      ) : (
        <div className={BLOG.grid}>
          {blog.posts.map((post, i) => (
            <article key={post.id} className="min-w-0">
              <a href={post.href} className={BLOG.card}>
                <div className={BLOG.media}>
                  {post.imageUrl ? (
                    <img
                      src={post.imageUrl}
                      alt={post.imageAlt ?? ''}
                      loading={i > 3 ? 'lazy' : 'eager'}
                      className={BLOG.image}
                    />
                  ) : null}
                </div>
                <div className={BLOG.words}>
                  <p className={BLOG.meta}>
                    <time dateTime={post.publishedAt}>{post.dateLabel}</time>
                    {post.author ? ` · ${post.author}` : null}
                  </p>
                  <h2 className={BLOG.title}>{post.title}</h2>
                  {post.excerpt ? <p className={BLOG.excerpt}>{post.excerpt}</p> : null}
                </div>
              </a>
            </article>
          ))}
        </div>
      )}
      <KitBlogPages blog={blog} />
    </div>
  )
}
