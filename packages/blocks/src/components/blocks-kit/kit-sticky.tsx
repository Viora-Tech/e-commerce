import { KitStickyControls } from '@commerce/blocks/parts'
import { blocksKitContent as copy } from '../../data/blocks-kit'
import { asSlot, cx } from '../../slot-types'
import { BK } from '../blocks-theme/blocks-theme-styles'

export type KitStickyProps = {
  id?: string | undefined
  content: unknown
  position: 'bottom' | 'top'
  /** Every screen, or phones only. */
  devices: 'all' | 'phone'
  /** Shown from the start, or once the shopper scrolls past the first screen. */
  show: 'always' | 'scrolled'
  editing?: boolean | undefined
}

/**
 * A sticky bar frame: any blocks in a bar pinned to the top or bottom of the screen (a phone
 * "Add to cart" bar, a shipping note). In the editor it sits in the page with a note.
 */
export default function KitSticky({
  id,
  content,
  position,
  devices,
  show,
  editing,
}: KitStickyProps) {
  // Render logic
  const Content = asSlot(content)
  const bar = 'flex items-center justify-between gap-3 bg-(--background) px-4 py-3'

  return editing ? (
    <div data-block-id={id} className="flex flex-col gap-2">
      <p className={`text-xs ${BK.muted}`}>{copy.sticky.editorNote}</p>
      <div
        className={cx(bar, 'rounded-(--radius) border-(length:--border-width) border-(--border)')}
      >
        <Content className="flex w-full flex-wrap items-center gap-3" minEmptyHeight={48} />
      </div>
    </div>
  ) : (
    <div
      data-block-id={id}
      data-kit-sticky=""
      className={cx(
        bar,
        'fixed inset-x-0 z-40 shadow-lg transition-transform duration-300',
        position === 'top'
          ? 'top-0 border-b-(length:--border-width) border-(--border)'
          : 'bottom-0 border-t-(length:--border-width) border-(--border) pb-[max(0.75rem,env(safe-area-inset-bottom))]',
        devices === 'phone' && 'md:hidden',
        show === 'scrolled' && (position === 'top' ? '-translate-y-full' : 'translate-y-full'),
      )}
    >
      <Content className="flex w-full flex-wrap items-center gap-3" />
      {show === 'scrolled' ? <KitStickyControls position={position} /> : null}
    </div>
  )
}
