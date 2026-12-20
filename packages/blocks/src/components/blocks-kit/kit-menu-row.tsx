import { KitThemeRow } from '@commerce/blocks/parts'
import { cx, safeHref } from '../../slot-types'
import { DROPDOWN } from '../blocks-theme/blocks-header-styles'
import BlocksIcon from '../blocks-theme/blocks-icon'
import { BK } from '../blocks-theme/blocks-theme-styles'

export type KitMenuRowProps = {
  id?: string | undefined
  label: string
  icon: string
  kind: 'link' | 'wishlist' | 'theme'
  link: string
  line?: boolean | undefined
}

/**
 * One row of a Menu button's panel: an icon and a name that opens a page, opens the wishlist with
 * how many things are in it, or switches the store between light and dark.
 */
export default function KitMenuRow({ id, label, icon, kind, link, line }: KitMenuRowProps) {
  // Render logic
  return (
    <div data-block-id={id}>
      {line ? <div aria-hidden="true" className={DROPDOWN.line} /> : null}
      {kind === 'theme' ? (
        <KitThemeRow />
      ) : (
        <a href={safeHref(link) ?? '#'} className={cx(DROPDOWN.row, BK.focus)}>
          {icon ? (
            <span className={cx(DROPDOWN.glyph, '[&>svg]:size-[1.125rem] [&>svg]:text-inherit')}>
              <BlocksIcon icon={icon} size="small" />
            </span>
          ) : null}
          <span>{label}</span>
          {kind === 'wishlist' ? (
            <span
              data-wishlist-count=""
              hidden
              suppressHydrationWarning
              className={DROPDOWN.count}
            />
          ) : null}
        </a>
      )}
    </div>
  )
}
