import { useState } from 'react'
import { navigationContent } from '../../data/navigation'
import { cx, safeHref } from '../../slot-types'
import Icon from '../icon'
import { BAR } from './blocks-header-styles'
import type { BlocksMenuLink } from './blocks-menu'
import BlocksMenuPreview from './blocks-menu-preview'

type BlocksMenuPanelProps = {
  link: BlocksMenuLink
  preview?: { collection: string } | undefined
  /** The panel is open or about to be: its products may load. */
  active: boolean
}

/** More links than this run in three columns instead of one. */
const ONE_COLUMN_MAX = 10

/** The handle in a `/collections/<handle>` link (a market's prefix allowed), else null. */
function collectionOf(href: string): string | null {
  const match = /\/collections\/([^/?#]+)/.exec(href)
  return match?.[1] ? decodeURIComponent(match[1]) : null
}

const keyOf = (link: BlocksMenuLink) => `${link.href}|${link.label}`

/**
 * One open panel of the header's menu: its links as rows with the products of the pointed-at
 * collection beside them, or, when they have sub-links of their own, as named groups.
 */
export default function BlocksMenuPanel({ link, preview, active }: BlocksMenuPanelProps) {
  // Hooks
  const [pointed, setPointed] = useState<string | null>(null)

  // Event handlers
  const handlePoint = (child: BlocksMenuLink) => {
    const collection = collectionOf(child.href)
    if (collection) setPointed(collection)
  }

  // Render logic
  const children = link.links ?? []
  const href = safeHref(link.href)

  return children.some((child) => child.links?.length) ? (
    <div className={BAR.panelInner}>
      <ul className={cx(BAR.groups, 'flex-1')}>
        {children.map((child) => (
          <li key={keyOf(child)}>
            <a href={safeHref(child.href) ?? '#'} className={cx(BAR.row, BAR.groupHead)}>
              <span className={BAR.drawn}>{child.label}</span>
              <Icon name="chevron-down" size={14} />
            </a>
            <ul className={BAR.subs}>
              {(child.links ?? []).map((leaf) => (
                <li key={keyOf(leaf)}>
                  <a href={safeHref(leaf.href) ?? '#'} className={BAR.sub}>
                    {leaf.label}
                  </a>
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
    </div>
  ) : (
    <div className={BAR.panelInner}>
      <div className={preview ? BAR.linksBeside : BAR.links}>
        <ul className={children.length > ONE_COLUMN_MAX ? BAR.rowsWide : BAR.rows}>
          {children.map((child) => (
            <li
              key={keyOf(child)}
              onPointerEnter={() => handlePoint(child)}
              onFocus={() => handlePoint(child)}
            >
              <a href={safeHref(child.href) ?? '#'} className={cx(BAR.row, BAR.rowQuiet)}>
                <span className={BAR.drawn}>{child.label}</span>
                <Icon name="chevron-down" size={14} />
              </a>
            </li>
          ))}
        </ul>
        {href && href !== '#' ? (
          <a href={href} className={BAR.all}>
            <span className={BAR.drawn}>{navigationContent.viewAll(link.label)}</span>
            <Icon name="arrow" size={20} />
          </a>
        ) : null}
      </div>
      {preview ? (
        <BlocksMenuPreview
          collection={pointed ?? preview.collection}
          fallback={preview.collection}
          active={active}
        />
      ) : null}
    </div>
  )
}
