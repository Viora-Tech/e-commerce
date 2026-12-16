/**
 * The Blocks theme's blog post and 404 page types (`./blocks-theme-article.tsx`,
 * `./blocks-theme-not-found.tsx`). Plain data, so the theme pack lists them with no import cycle.
 */

/** Sections of the page itself. */
export const BLOCKS_ARTICLE_SECTIONS = [
  'BlocksMainArticle',
  'BlocksMorePosts',
  'BlocksMainNotFound',
] as const

/** The pieces of a post: they go inside the Blog post section (the grid inside More posts too). */
export const BLOCKS_ARTICLE_BLOCKS = [
  'BlocksArticleTitle',
  'BlocksArticleMeta',
  'BlocksArticleImage',
  'BlocksArticleBody',
  'BlocksArticleShare',
  'BlocksPostGrid',
] as const

export type BlocksArticleType =
  | (typeof BLOCKS_ARTICLE_SECTIONS)[number]
  | (typeof BLOCKS_ARTICLE_BLOCKS)[number]
export type BlocksArticleProps = Record<BlocksArticleType, Record<string, unknown>>
