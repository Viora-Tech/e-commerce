import { kitPagesContent as copy } from '../../../data/kit-added/pages'
import { BUTTON } from '../../blocks-theme/blocks-theme-styles'
import Icon from '../../icon'
import type { ShownPost } from '../post-scope'
import { SERIES } from './content-page-styles'

type KitSeriesProps = {
  posts: ShownPost[]
  /** The open post's path: marked in the list, and where Previous and Next count from. */
  current: string | undefined
  /** Letters of each excerpt; 0 for all of it. */
  letters: number
}

const short = (text: string, letters: number) =>
  letters > 0 && text.length > letters ? `${text.slice(0, letters - 1).trimEnd()}…` : text

/** Every post of a series in order, the open one marked, then the ones before and after it. */
export default function KitSeries({ posts, current, letters }: KitSeriesProps) {
  // Render logic
  const at = posts.findIndex((p) => p.href === current)
  const previous = at > 0 ? posts[at - 1] : undefined
  const next = at >= 0 ? posts[at + 1] : undefined

  return (
    <div data-slot="series" className="flex w-full flex-col gap-8">
      <ol className={SERIES.list}>
        {posts.map((post) => (
          <li
            key={post.href}
            className={`${post.number ? SERIES.item : SERIES.plain} ${post.href === current ? SERIES.current : ''}`}
          >
            {post.number ? <span className={SERIES.number}>{post.number}</span> : null}
            <div className="min-w-0">
              {post.href === current ? (
                <span className={SERIES.title} aria-current="page">
                  {post.title}
                </span>
              ) : (
                <a href={post.href} className={`${SERIES.title} ${SERIES.cover}`}>
                  {post.title}
                </a>
              )}
              {post.excerpt ? (
                <p className={SERIES.excerpt}>{short(post.excerpt, letters)}</p>
              ) : null}
            </div>
          </li>
        ))}
      </ol>
      {previous || next ? (
        <nav className={SERIES.nav} aria-label={copy.ui.seriesNav}>
          {previous ? (
            <a
              href={previous.href}
              rel="prev"
              className={`${BUTTON.base} ${BUTTON.quiet} ${SERIES.step} ${SERIES.stepBack}`}
            >
              <Icon name="arrow-right" size={14} />
              {previous.title}
            </a>
          ) : null}
          {next ? (
            <a
              href={next.href}
              rel="next"
              className={`${BUTTON.base} ${BUTTON.raised} ${SERIES.step} ${SERIES.stepNext}`}
            >
              {next.title}
              <Icon name="arrow-right" size={14} />
            </a>
          ) : null}
        </nav>
      ) : null}
    </div>
  )
}
