import { parseRichText, RichTextRenderer } from '@commerce/richtext'
import { blocksBrowseContent as copy } from '../../data/blocks-theme-browse'
import type { BlocksBrowseView } from '../../types'
import Picture from '../picture'
import { BANNER } from './blocks-browse-styles'
import { BANNER_PANEL } from './blocks-listing-styles'

type BlocksBrowseBannerProps = {
  view: BlocksBrowseView
  showTitle?: boolean | undefined
  showDescription?: boolean | undefined
  showImage?: boolean | undefined
  /** `panel`: the name large in a lit panel; `plain` (default): words on the page. */
  look?: 'plain' | 'panel' | undefined
  /** How many products, in the panel's corner. */
  showCount?: boolean | undefined
}

/** The collection's header: its title, description and picture (a search page: the words). */
export default function BlocksBrowseBanner({
  view,
  showTitle = true,
  showDescription = true,
  showImage = true,
  look = 'plain',
  showCount = false,
}: BlocksBrowseBannerProps) {
  // Render logic
  const doc = showDescription && view.description ? parseRichText(view.description as never) : null
  const plain =
    !doc && showDescription && typeof view.description === 'string' ? view.description : ''
  const panel = look === 'panel'
  const S = panel ? { ...BANNER, ...BANNER_PANEL } : BANNER

  return (
    <div className={S.root} data-slot="collection-banner">
      <div className={S.words}>
        {showTitle ? <h1 className={S.title}>{view.title}</h1> : null}
        {doc ? (
          <div className={S.text}>
            <RichTextRenderer data={doc} />
          </div>
        ) : plain ? (
          <p className={`m-0 ${S.text}`}>{plain}</p>
        ) : null}
      </div>
      {showImage && view.imageUrl ? (
        <div className={S.image}>
          <Picture
            image={{ url: view.imageUrl, alt: null, variants: view.imageVariants }}
            alt=""
            fill
            loading="eager"
            sizes="100vw"
          />
        </div>
      ) : null}
      {panel && showCount ? (
        <p className={BANNER_PANEL.count}>{copy.ui.count(view.total)}</p>
      ) : null}
    </div>
  )
}
