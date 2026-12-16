/**
 * Copy for the Blocks theme's blog post and 404 pages (`sections/blocks-theme-article.tsx`,
 * `sections/blocks-theme-not-found.tsx`): names, settings and the words a new section starts
 * with. Plain words; no dashes.
 */
export const blocksArticleContent = {
  labels: {
    BlocksMainArticle: 'Blog post',
    BlocksArticleTitle: 'Title',
    BlocksArticleMeta: 'Date and author',
    BlocksArticleImage: 'Featured image',
    BlocksArticleBody: 'Content',
    BlocksArticleShare: 'Share buttons',
    BlocksMorePosts: 'More posts',
    BlocksPostGrid: 'Posts',
    BlocksMainNotFound: 'Not found',
  },
  fields: {
    size: 'Size',
    small: 'Small',
    medium: 'Medium',
    large: 'Large',
    showDate: 'Show date',
    showAuthor: 'Show author',
    showReadingTime: 'Show reading time',
    ratio: 'Picture shape',
    wide: 'Wide',
    square: 'Square',
    natural: 'Original',
    shareLabel: 'Label',
    limit: 'Posts',
    columns: 'Columns',
    phoneColumns: 'On phone',
    showPictures: 'Show pictures',
    showDates: 'Show dates',
    yes: 'Yes',
    no: 'No',
  },
  ui: {
    by: (name: string) => `By ${name}`,
    share: (network: string) => `Share on ${network}`,
  },
  hints: {
    noPost: 'Shown on blog posts. Open a blog post to see it here.',
    noImage: 'This post has no featured image.',
    noPosts: 'Your other blog posts show here.',
  },
  defaults: {
    share: 'Share',
    morePosts: 'More posts',
    notFoundHeading: 'Page not found',
    notFoundText: '<p>This page has moved or no longer exists. Try a search, or go back.</p>',
    notFoundButton: 'Back to shop',
  },
}
