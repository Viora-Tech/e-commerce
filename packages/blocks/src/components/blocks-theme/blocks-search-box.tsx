import { blocksBrowseContent as copy } from '../../data/blocks-theme-browse'
import Icon from '../icon'
import { SEARCH_BOX } from './blocks-browse-styles'
import { BK, BUTTON } from './blocks-theme-styles'

type BlocksSearchBoxProps = {
  q: string
  placeholder: string
  button: string
}

/** The search page's own box: a GET form to /search that keeps the words searched. */
export default function BlocksSearchBox({ q, placeholder, button }: BlocksSearchBoxProps) {
  // Render logic
  return (
    <form action="/search" method="get" className={SEARCH_BOX.form}>
      <input
        type="search"
        name="q"
        defaultValue={q}
        placeholder={placeholder || copy.ui.searchPlaceholder}
        aria-label={copy.ui.search}
        className={`${SEARCH_BOX.input} ${BK.focus}`}
      />
      <button
        type="submit"
        className={`${BUTTON.base} ${BUTTON.default} ${BK.focus}`}
        aria-label={copy.ui.search}
      >
        {button ? button : <Icon name="search" size={18} />}
      </button>
    </form>
  )
}
