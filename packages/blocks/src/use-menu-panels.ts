import {
  type FocusEvent,
  type KeyboardEvent,
  type PointerEvent,
  type RefObject,
  useEffect,
  useRef,
  useState,
} from 'react'
import { flushSync } from 'react-dom'
import { MENU_CLOSE_DELAY_MS, MENU_OPEN_DELAY_MS } from './data/navigation'

/**
 * True only inside Customize's preview iframe (`data-customize-preview`,
 * set by `PreviewFrame`), before the pointer has genuinely moved there. A
 * section mounting under a stationary cursor — e.g. right after selecting it
 * in the tree — can otherwise fire a real `pointerenter` that opens a nav
 * dropdown nobody asked to open. The live storefront never sets this
 * attribute, so hover-to-open there is unaffected.
 */
function isHoverIntentSuppressed(): boolean {
  const root = document.documentElement
  return root.hasAttribute('data-customize-preview') && !root.hasAttribute('data-pointer-moved')
}

type MenuPanelsOptions = {
  navRef: RefObject<HTMLElement | null>
  /** The item pointed at or focused, for the moving indicator. */
  onPoint: (item: Element) => void
  /** The pointer left and nothing is open. */
  onLeave: () => void
}

/**
 * The behaviour of a menu row whose items open panels: hover with a short intent delay, click,
 * and the keyboard (down opens and walks the panel, Escape closes it and returns to its button,
 * leaving the menu closes it). Triggers carry `data-trigger`, panels `data-panel`, both the
 * item's index.
 */
export function useMenuPanels({ navRef, onPoint, onLeave }: MenuPanelsOptions) {
  const [openIndex, setOpenIndex] = useState<number | null>(null)
  // Items whose panel pictures may load: hovered, focused or opened once (see `warm`).
  const [warmed, setWarmed] = useState<number[]>([])
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    return () => {
      if (timer.current) clearTimeout(timer.current)
    }
  }, [])

  // A closed panel is only `visibility: hidden`, so every card photo used to load on every
  // page view. Photos are drawn from the first hover (during the open delay, so they are on
  // their way before the panel shows), focus or tap instead; the links are always in the HTML.
  const warm = (index: number) =>
    setWarmed((prev) => (prev.includes(index) ? prev : [...prev, index]))

  const schedule = (next: number | null, delay: number) => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => setOpenIndex(next), delay)
  }

  const panelLinks = (index: number) =>
    Array.from(
      navRef.current?.querySelectorAll<HTMLAnchorElement>(`[data-panel="${index}"] a`) ?? [],
    )

  const focusTrigger = (index: number) =>
    navRef.current?.querySelector<HTMLButtonElement>(`[data-trigger="${index}"]`)?.focus()

  const handlePointerEnter = (index: number | null, event: PointerEvent<HTMLElement>) => {
    // Touch fires pointerenter too; there, the click that follows is the intent.
    if (event.pointerType !== 'mouse') return
    onPoint(event.currentTarget)
    if (index !== null && isHoverIntentSuppressed()) return
    if (index !== null) warm(index)
    const opening = index !== null && openIndex === null
    schedule(index, opening ? MENU_OPEN_DELAY_MS : 0)
  }

  const handlePointerLeave = (event: PointerEvent) => {
    if (event.pointerType !== 'mouse') return
    if (openIndex === null) onLeave()
    schedule(null, MENU_CLOSE_DELAY_MS)
  }

  const handleItemFocus = (index: number, event: FocusEvent<HTMLElement>) => {
    onPoint(event.currentTarget)
    warm(index)
  }

  const handleToggle = (index: number) => {
    if (timer.current) clearTimeout(timer.current)
    warm(index)
    setOpenIndex((prev) => (prev === index ? null : index))
  }

  const handleTriggerKeyDown = (index: number, event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === 'Escape') {
      setOpenIndex(null)
      return
    }
    if (event.key !== 'ArrowDown') return
    event.preventDefault()
    // Commit the open panel now so its first link is visible, and so focusable.
    flushSync(() => setOpenIndex(index))
    panelLinks(index)[0]?.focus()
  }

  // One listener on the nav: it only acts when focus is inside an open panel.
  const handlePanelKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const panel = (event.target as HTMLElement).closest<HTMLElement>('[data-panel]')
    if (!panel) return
    const index = Number(panel.dataset.panel)
    const items = panelLinks(index)
    const at = items.indexOf(document.activeElement as HTMLAnchorElement)
    if (event.key === 'Escape') {
      event.preventDefault()
      setOpenIndex(null)
      focusTrigger(index)
    } else if (event.key === 'ArrowDown') {
      event.preventDefault()
      items[(at + 1) % items.length]?.focus()
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      if (at <= 0) focusTrigger(index)
      else items[at - 1]?.focus()
    }
  }

  const handleBlur = (event: FocusEvent<HTMLElement>) => {
    if (!navRef.current?.contains(event.relatedTarget as Node | null)) setOpenIndex(null)
  }

  return {
    openIndex,
    warmed,
    handlePointerEnter,
    handlePointerLeave,
    handleItemFocus,
    handleToggle,
    handleTriggerKeyDown,
    handlePanelKeyDown,
    handleBlur,
  }
}
