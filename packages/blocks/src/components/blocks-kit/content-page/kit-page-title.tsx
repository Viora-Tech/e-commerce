import { kitPagesContent as copy } from '../../../data/kit-added/pages'
import BlocksCardHint from '../../blocks-theme/blocks-card-hint'
import { headingType } from '../../blocks-theme/blocks-look-styles'

type KitPageTitleProps = {
  /** The open page's or blog's title; blank anywhere else. */
  title: string
  center: boolean
  editing: boolean
}

/** The title of the page or blog being read: the page's one main heading. */
export default function KitPageTitle({ title, center, editing }: KitPageTitleProps) {
  // Early returns
  if (!title) return editing ? <BlocksCardHint text={copy.hints.page} /> : null

  return (
    <h1
      className={`${headingType('h1', 'tight')} wrap-anywhere ${center ? 'w-full text-center!' : ''}`}
    >
      {title}
    </h1>
  )
}
