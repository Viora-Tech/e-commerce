'use client'

import { useEffect, useRef } from 'react'
import { navigationContent } from '../data/navigation'
import type { MenuCard } from '../header-menu'
import type { NavLink } from '../types'
import { useMenuPanels } from '../use-menu-panels'
import { useNavIndicator } from '../use-nav-indicator'
import HeaderMenuPanel from './header-menu-panel'
import Icon from './icon'

type HeaderNavProps = {
  links: NavLink[]
  /** Each top-level item's dropdown cards, by its id (`header-menu.ts`). */
  cards?: Record<string, MenuCard[]> | undefined
  /** The hover indicator: a glowing underline or a sliding pill. */
  menuHover?: 'underline' | 'pill' | undefined
}

const copy = navigationContent

/** A parent whose children have children of their own opens the full-width mega menu. */
function isMega(link: NavLink): boolean {
  return (link.children ?? []).some((child) => (child.children?.length ?? 0) > 0)
}

/**
 * The desktop menu. A top-level item with children opens on hover (with a short
 * intent delay), click or keyboard: a dropdown for two levels, the full-width
 * panel for three levels or when the item has cards (grouped columns or a list on
 * the left, cards on the right). Arrow keys walk the open panel, Escape closes it
 * and returns focus to its trigger. An underline or pill follows the pointer.
 */
export default function HeaderNav({ links, cards = {}, menuHover = 'underline' }: HeaderNavProps) {
  // Hooks
  const navRef = useRef<HTMLElement>(null)
  const { indicatorRef, moveTo, hide } = useNavIndicator(menuHover)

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

  // The indicator rests on the open item, and leaves with the pointer once nothing is open.
  useEffect(() => {
    const list = navRef.current?.querySelector('.header__menu-list')
    if (openIndex !== null) moveTo(list?.querySelector(`[data-item="${openIndex}"]`))
    else if (!list?.matches(':hover')) hide()
  }, [openIndex, moveTo, hide])

  // Render logic
  return (
    <nav
      ref={navRef}
      aria-label={copy.primary}
      onPointerLeave={handlePointerLeave}
      onBlur={handleBlur}
      onKeyDown={handlePanelKeyDown}
    >
      <ul className={`header__menu-list ${menuHover === 'pill' ? 'has-nav-pill' : 'has-nav-line'}`}>
        <li ref={indicatorRef} className="header__menu-pill" aria-hidden="true" />
        {links.map((link, index) => {
          const children = link.children ?? []
          if (children.length === 0) {
            return (
              <li
                key={link.id}
                className="header__menu-item"
                onPointerEnter={(event) => handlePointerEnter(null, event)}
                onFocus={(event) => moveTo(event.currentTarget)}
              >
                <a href={link.href} className="header__menu-link">
                  {link.label}
                </a>
              </li>
            )
          }
          const mega = isMega(link)
          const itemCards = cards[link.id] ?? []
          const wide = mega || itemCards.length > 0
          const open = openIndex === index
          const panelId = `header-menu-${index}`
          return (
            <li
              key={link.id}
              data-item={index}
              className={
                wide ? 'header__menu-item' : 'header__menu-item header__menu-item--dropdown'
              }
              onPointerEnter={(event) => handlePointerEnter(index, event)}
              onFocus={(event) => handleItemFocus(index, event)}
            >
              <button
                type="button"
                className="header__menu-link"
                data-trigger={index}
                aria-expanded={open}
                aria-controls={panelId}
                onClick={() => handleToggle(index)}
                onKeyDown={(event) => handleTriggerKeyDown(index, event)}
              >
                {link.label}
                <Icon name="chevron-down" size={12} />
              </button>
              {wide ? (
                <div
                  id={panelId}
                  data-panel={index}
                  className={`header__expansion-panel${open ? ' is-open' : ''}`}
                >
                  <div className="header__expansion-panel-inner">
                    <div className="page-width">
                      <HeaderMenuPanel
                        link={link}
                        columns={mega}
                        cards={itemCards}
                        media={open || warmed.includes(index)}
                      />
                    </div>
                  </div>
                </div>
              ) : (
                <div
                  id={panelId}
                  data-panel={index}
                  className={`header__dropdown${open ? ' is-open' : ''}`}
                >
                  <ul className="header__dropdown-list">
                    {children.map((child) => (
                      <li key={child.id}>
                        <a href={child.href} className="header__dropdown-link">
                          {child.label}
                        </a>
                      </li>
                    ))}
                    <li className="header__dropdown-all">
                      <a href={link.href} className="header__dropdown-link">
                        {copy.viewAll(link.label)}
                      </a>
                    </li>
                  </ul>
                </div>
              )}
            </li>
          )
        })}
      </ul>
    </nav>
  )
}
