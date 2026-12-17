import { kitPagesContent as copy } from '../../../data/kit-added/pages'
import type { BlocksBlogView } from '../../../types'
import { BLOG } from './content-page-styles'

type KitBlogTagsProps = { blog: BlocksBlogView }

/** The blog's tags as links that narrow its list; nothing for a blog with no tags. */
export default function KitBlogTags({ blog }: KitBlogTagsProps) {
  // Early returns
  if (blog.tags.length === 0) return null

  // Render logic
  const chips = [null, ...blog.tags].map((tag) => ({
    label: tag ?? copy.ui.allPosts,
    href: tag ? `${blog.path}?tag=${encodeURIComponent(tag)}` : blog.path,
    on: tag === blog.tag,
  }))

  return (
    <nav aria-label={copy.ui.filterLabel}>
      <ul className={BLOG.tags}>
        {chips.map((chip) => (
          <li key={chip.href}>
            <a
              href={chip.href}
              aria-current={chip.on ? 'page' : undefined}
              className={`${BLOG.tag} ${chip.on ? BLOG.tagOn : BLOG.tagOff}`}
            >
              {chip.label}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  )
}
