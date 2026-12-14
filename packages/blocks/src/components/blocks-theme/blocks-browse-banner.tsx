import { parseRichText, RichTextRenderer } from '@commerce/richtext'
import type { BlocksBrowseView } from '../../types'
import { BANNER } from './blocks-browse-styles'

type BlocksBrowseBannerProps = {
  view: BlocksBrowseView
  showTitle?: boolean | undefined
  showDescription?: boolean | undefined
  showImage?: boolean | undefined
}

/** The collection's header: its title, description and picture (a search page: the words). */
export default function BlocksBrowseBanner({
  view,
  showTitle = true,
  showDescription = true,
  showImage = true,
}: BlocksBrowseBannerProps) {
  // Render logic
  const doc = showDescription && view.description ? parseRichText(view.description as never) : null
  const plain =
    !doc && showDescription && typeof view.description === 'string' ? view.description : ''

  return (
    <div className={BANNER.root} data-slot="collection-banner">
      <div className={BANNER.words}>
        {showTitle ? <h1 className={BANNER.title}>{view.title}</h1> : null}
        {doc ? (
          <div className={BANNER.text}>
            <RichTextRenderer data={doc} />
          </div>
        ) : plain ? (
          <p className={`m-0 ${BANNER.text}`}>{plain}</p>
        ) : null}
      </div>
      {showImage && view.imageUrl ? (
        <div className={BANNER.image}>
          <img src={view.imageUrl} alt="" loading="eager" />
        </div>
      ) : null}
    </div>
  )
}
