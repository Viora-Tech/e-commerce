import { parseRichText, RichTextRenderer } from '@commerce/richtext'
import { kitPagesContent as copy } from '../../../data/kit-added/pages'
import type { BlocksBlogView, BlocksPageView } from '../../../types'
import BlocksCardHint from '../../blocks-theme/blocks-card-hint'
import { PAGE_TEXT } from './content-page-styles'

type KitPageTextProps = {
  page: BlocksPageView | undefined
  blog: BlocksBlogView | undefined
  editing: boolean
}

/** The page as written in Content › Pages, or a blog's own description. */
export default function KitPageText({ page, blog, editing }: KitPageTextProps) {
  // Early returns
  if (page?.body) return <RichTextRenderer data={parseRichText(page.body)} className={PAGE_TEXT} />
  if (blog?.intro)
    return <p className="m-0 max-w-[44rem] text-base text-(--muted-foreground)">{blog.intro}</p>

  return editing && !page && !blog ? <BlocksCardHint text={copy.hints.page} /> : null
}
