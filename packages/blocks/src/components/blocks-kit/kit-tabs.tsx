import { asSlot, cx } from '../../slot-types'
import KitTabsControls from './kit-tabs-controls'

export type KitTabsProps = {
  id?: string | undefined
  /** The tabs: one Tab block each (its label and its blocks). */
  content: unknown
  /** The tabs' labels in order, filled from the Tab blocks when the page resolves. */
  labels?: string[] | undefined
  alignment: 'left' | 'center'
  look: 'pills' | 'underline' | 'outline'
  /** Space between the buttons and the tab, px. */
  gap?: number | undefined
  /** The chosen tab's cards rise in one after the other. */
  enter?: boolean | undefined
  editing?: boolean | undefined
}

/**
 * A tabs group: a row of tab buttons over its Tab blocks, one shown at a time. The server draws
 * the first tab only (no jump when the page goes live); every tab stays in the page's markup, and
 * a small client part (the buttons) shows the chosen one.
 */
export default function KitTabs({
  id,
  content,
  labels = [],
  alignment,
  look,
  gap = 24,
  enter = false,
}: KitTabsProps) {
  // Render logic
  const Content = asSlot(content)
  const spacing = gap === 24 ? {} : { style: { gap: `${gap / 16}rem` } }

  return (
    <div data-block-id={id} className="flex flex-col gap-6" {...spacing}>
      <KitTabsControls labels={labels} alignment={alignment} look={look} enter={enter} />
      <Content
        className={cx('flex flex-col', '[&>*:not(:first-child)]:hidden')}
        minEmptyHeight={96}
      />
    </div>
  )
}
