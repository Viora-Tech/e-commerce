import { asSlot, cx } from '../../slot-types'
import KitLater from './kit-later'
import KitTabsControls from './kit-tabs-controls'
import type { LaterLoader } from './later'
import { laterFrom } from './later-slot'

export type KitTabsProps = {
  id?: string | undefined
  /** The tabs: one Tab block each (its label and its blocks). */
  content: unknown
  /** The tabs' labels in order, filled from the Tab blocks when the page resolves. */
  labels?: string[] | undefined
  alignment: 'left' | 'center'
  look: 'pills' | 'underline' | 'outline' | 'joined'
  /** On a computer the buttons sit at the right of the Tabs heading above, not under it. */
  beside?: boolean | undefined
  /** Space between the buttons and the tab, px. */
  gap?: number | undefined
  /** The chosen tab's cards rise in one after the other. */
  enter?: boolean | undefined
  /** The first tab is open when the page loads; off leaves every tab closed until one is picked. */
  openFirst?: boolean | undefined
  /** The storefront's loader: the other tabs' products come later (`./later.ts`). */
  load?: LaterLoader | undefined
  editing?: boolean | undefined
}

/**
 * A tabs group: a row of tab buttons over its Tab blocks, one shown at a time. The server draws
 * the first tab only (no jump when the page goes live), and a small client part (the buttons)
 * shows the chosen one. With a loader, tabs that hold products come just before they are opened.
 */
export default function KitTabs({
  id,
  content,
  labels = [],
  alignment,
  look,
  beside = false,
  gap = 24,
  enter = false,
  openFirst = true,
  load,
}: KitTabsProps) {
  // Render logic
  const Content = asSlot(content)
  const spacing = gap === 24 ? {} : { style: { gap: `${gap / 16}rem` } }

  const parts = (
    <>
      <KitTabsControls
        labels={labels}
        alignment={alignment}
        look={look}
        enter={enter}
        openFirst={openFirst}
        beside={beside}
      />
      <Content
        className={cx(
          'flex flex-col',
          openFirst ? '[&>*:not(:first-child)]:hidden' : '[&>*]:hidden',
        )}
        minEmptyHeight={96}
        {...(load ? { later: laterFrom(1) } : {})}
      />
    </>
  )

  return (
    <div
      data-block-id={id}
      className={beside ? 'relative flex flex-col gap-6' : 'flex flex-col gap-6'}
      {...spacing}
    >
      {load ? <KitLater load={load}>{parts}</KitLater> : parts}
    </div>
  )
}
