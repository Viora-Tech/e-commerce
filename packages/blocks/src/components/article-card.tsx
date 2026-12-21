import type { CardArticle } from '../types'
import Picture from './picture'

type ArticleCardProps = {
  article: CardArticle
  /** `list` lays the image beside the text instead of above it. */
  layout?: 'grid' | 'list'
  lazy?: boolean
}

/** A blog post card: featured image, date, title and excerpt. */
export default function ArticleCard({ article, layout = 'grid', lazy = true }: ArticleCardProps) {
  // Render logic
  return (
    <article className="article-card" data-layout={layout}>
      <a href={article.href} className="article-card__link">
        <div className="article-card__media">
          {article.imageUrl ? (
            <Picture
              image={{ url: article.imageUrl, alt: null, variants: article.imageVariants }}
              alt={article.imageAlt ?? ''}
              fill
              sizes="(min-width: 48rem) 50vw, 100vw"
              loading={lazy ? 'lazy' : 'eager'}
              className="article-card__image"
            />
          ) : null}
        </div>
        <div className="article-card__body">
          <p className="article-card__meta text-caption">
            <time dateTime={article.publishedAt}>{article.dateLabel}</time>
            {article.author ? <span> · {article.author}</span> : null}
          </p>
          <h3 className="article-card__title">{article.title}</h3>
          {article.excerpt ? <p className="article-card__excerpt">{article.excerpt}</p> : null}
        </div>
      </a>
    </article>
  )
}
