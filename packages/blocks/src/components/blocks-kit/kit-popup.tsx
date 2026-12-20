import { KitPopupControls } from '@commerce/blocks/parts'
import { blocksKitContent as copy } from '../../data/blocks-kit'
import { asSlot, cx } from '../../slot-types'
import { BK } from '../blocks-theme/blocks-theme-styles'
import type { PopupTrigger } from './kit-popup-controls'

export type KitPopupProps = {
  id?: string | undefined
  content: unknown
  trigger: PopupTrigger
  /** Seconds after the page opens, for `delay`. */
  delay: number
  /** Shown again after this many days once closed (0: every visit). */
  againDays: number
  size: 'small' | 'medium' | 'large'
  editing?: boolean | undefined
}

const WIDTH = { small: 'max-w-sm', medium: 'max-w-lg', large: 'max-w-3xl' }

/**
 * A pop-up frame: any blocks in a dialog over the page that opens after a delay, when the
 * pointer leaves for the tab bar, or halfway down the page, and stays closed for a few days once
 * closed. In the editor it sits in the page, open, with a line saying when it shows.
 */
export default function KitPopup({
  id,
  content,
  trigger,
  delay,
  againDays,
  size,
  editing,
}: KitPopupProps) {
  // Render logic
  const Content = asSlot(content)
  const box = cx(
    'relative w-full rounded-(--radius) border-(length:--border-width) border-(--border) bg-(--background) p-6 shadow-xl',
    WIDTH[size] ?? WIDTH.medium,
  )

  return editing ? (
    <div data-block-id={id} className="flex flex-col items-center gap-2">
      <p className={`text-xs ${BK.muted}`}>{copy.popup.editorNote[trigger] ?? ''}</p>
      <div className={box}>
        <Content className="flex flex-col gap-4" minEmptyHeight={96} />
      </div>
    </div>
  ) : (
    <div
      data-block-id={id}
      data-kit-popup=""
      hidden
      className="fixed inset-0 z-50 grid place-items-center bg-black/50 p-4"
    >
      <div role="dialog" aria-modal="true" className={box}>
        <Content className="flex flex-col gap-4" />
        <KitPopupControls
          storageKey={`kit-popup:${id ?? 'popup'}`}
          trigger={trigger}
          delaySeconds={Math.max(0, Math.min(120, Number(delay) || 0))}
          againDays={Math.max(0, Math.min(365, Number(againDays) || 0))}
        />
      </div>
    </div>
  )
}
