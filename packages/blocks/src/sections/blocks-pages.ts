import type { ComponentConfig } from '@puckeditor/core'
import type { ArticleLoader } from '../blog-posts-block'
import type { BlocksArticleProps } from './blocks-article-types'
import { type BlocksThemeProps, blocksThemeSections } from './blocks-theme'
import { blocksArticleSections } from './blocks-theme-article'
import { blocksNotFoundSection } from './blocks-theme-not-found'

type Options = Parameters<typeof blocksThemeSections>[0] & {
  loadArticles?: ArticleLoader | undefined
}

export type BlocksThemePageProps = BlocksThemeProps & BlocksArticleProps

/** Every Blocks theme config: its sections and blocks, then the blog post and 404 pages over them. */
export function blocksThemeWithPages({
  loadArticles,
  ...options
}: Options): Record<keyof BlocksThemePageProps, ComponentConfig> {
  const theme = blocksThemeSections(options)
  return {
    ...theme,
    ...blocksArticleSections(theme, loadArticles),
    ...blocksNotFoundSection(theme),
  } as Record<keyof BlocksThemePageProps, ComponentConfig>
}
