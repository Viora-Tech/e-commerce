import { blocksBrowseContent as copy } from '../../data/blocks-theme-browse'
import Icon from '../icon'
import { SEARCH_BOX } from './blocks-browse-styles'
import { SEARCH_FIELD } from './blocks-listing-styles'
import { BK, BUTTON } from './blocks-theme-styles'

type BlocksSearchBoxProps = {
  q: string
  placeholder: string
  button: string
  /** `field`: a larger field with a magnifier in it, as wide as its place, and a raised button. */
  look?: 'plain' | 'field' | undefined
}

/** The search page's own box: a GET form to /search that keeps the words searched. */
export default function BlocksSearchBox({
  q,
  placeholder,
  button,
  look = 'plain',
}: BlocksSearchBoxProps) {
  // Render logic
  const large = look === 'field'
  const input = (
    <input
      type="search"
      name="q"
      defaultValue={q}
      placeholder={placeholder || copy.ui.searchPlaceholder}
      aria-label={copy.ui.search}
      className={large ? SEARCH_FIELD.input : `${SEARCH_BOX.input} ${BK.focus}`}
    />
  )

  return (
    <form action="/search" method="get" className={large ? SEARCH_FIELD.form : SEARCH_BOX.form}>
      {large ? (
        <span className={SEARCH_FIELD.field}>
          <Icon name="search" size={16} />
          {input}
        </span>
      ) : (
        input
      )}
      <button
        type="submit"
        className={`${BUTTON.base} ${large ? BUTTON.raised : BUTTON.default} ${BK.focus}`}
        aria-label={copy.ui.search}
      >
        {button ? button : <Icon name="search" size={18} />}
      </button>
    </form>
  )
}
