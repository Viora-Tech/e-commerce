'use client'

import { useEffect, useRef } from 'react'
import { navigationContent } from '../../data/navigation'
import { cx, safeHref } from '../../slot-types'
import { useMenuPanels } from '../../use-menu-panels'
import { useNavIndicator } from '../../use-nav-indicator'
import Icon from '../icon'
import { FLOAT } from './blocks-header-float-styles'
import { BAR } from './blocks-header-styles'
import type { BlocksMenuLink } from './blocks-menu'
import BlocksMenuPanel from './blocks-menu-panel'
import { WIDE_INNER } from './blocks-theme-styles'

type BlocksMenuBarProps = {
  id?: string | undefined
  /** Read out as the menu's name. */
  label: string
  links: BlocksMenuLink[]
  /** Products beside an open panel's links: the pointed-at collection's, or this one's. */
  preview?: { collection: string } | undefined
  /** Extra classes on the menu's box (the screens it shows on). */
  className?: string | undefined
}

/**
 * A header's menu as a row whose items open full-width panels under the bar: the item's links,
 * and products from the one pointed at. Opens on hover, click or keyboard; every link is in the
 * page from the start, the products come when a panel is about to open.
 */
export default function BlocksMenuBar({
  id,
  label,
  links,
  preview,
  className,
}: BlocksMenuBarProps) {
  // Hooks
  const navRef = useRef<HTMLElement>(null)
  const { indicatorRef, moveTo, hide } = useNavIndicator<HTMLSpanElement>(
    'underline',
    '[data-menu-link]',
  )
  const {
    openIndex,
    warmed,
    handlePointerEnter,
    handlePointerLeave,
    handleItemFocus,
    handleToggle,
    handleTriggerKeyDown,
    handlePanelKeyDown,
    handleBlur,
  } = useMenuPanels({ navRef, onPoint: moveTo, onLeave: hide })

  // The line rests under the open item, and leaves with the pointer once nothing is open.
  useEffect(() => {
    if (openIndex !== null) moveTo(navRef.current?.querySelector(`[data-item="${openIndex}"]`))
    else if (!navRef.current?.matches(':hover')) hide()
  }, [openIndex, moveTo, hide])

  // Render logic
  return (
    <nav
      ref={navRef}
      data-block-id={id}
      aria-label={label || navigationContent.primary}
      className={className}
      onPointerLeave={handlePointerLeave}
      onBlur={handleBlur}
      onKeyDown={handlePanelKeyDown}
    >
      <ul className={BAR.list}>
        <li aria-hidden="true" className={BAR.start}>
          <span ref={indicatorRef} className={BAR.indicator} />
        </li>
        {links.map((link, index) => {
          const href = safeHref(link.href) ?? '#'
          const open = openIndex === index
          const panelId = `${id ?? 'menu'}-panel-${index}`
          if (!link.links?.length) {
            return (
              <li
                key={`${link.href}|${link.label}`}
                data-item={index}
                onPointerEnter={(event) => handlePointerEnter(null, event)}
                onFocus={(event) => moveTo(event.currentTarget)}
              >
                <a data-menu-link="" href={href} className={BAR.link}>
                  {link.label}
                </a>
              </li>
            )
          }
          return (
            <li
              key={`${link.href}|${link.label}`}
              data-item={index}
              onPointerEnter={(event) => handlePointerEnter(index, event)}
              onFocus={(event) => handleItemFocus(index, event)}
            >
              <button
                type="button"
                data-menu-link=""
                data-trigger={index}
                aria-expanded={open}
                aria-controls={panelId}
                onClick={() => handleToggle(index)}
                onKeyDown={(event) => handleTriggerKeyDown(index, event)}
                className={BAR.link}
              >
                {link.label}
                <span className={cx(BAR.chevron, open && 'rotate-180')}>
                  <Icon name="chevron-down" size={16} />
                </span>
              </button>
              <div
                id={panelId}
                data-panel={index}
                data-open={open ? '' : undefined}
                className={BAR.panel}
              >
                <div className={BAR.panelClip}>
                  <div
                    className={cx(WIDE_INNER.className, FLOAT.panelBox)}
                    style={WIDE_INNER.style}
                  >
                    <BlocksMenuPanel
                      link={link}
                      preview={preview}
                      active={open || warmed.includes(index)}
                    />
                  </div>
                </div>
              </div>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}
