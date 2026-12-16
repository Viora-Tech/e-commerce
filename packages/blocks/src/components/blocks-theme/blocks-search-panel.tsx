'use client'

import { type ChangeEvent, type MouseEvent, useRef, useState } from 'react'
import { blocksHeaderContent } from '../../data/blocks-header'
import { cx } from '../../slot-types'
import Icon from '../icon'
import { HEADER_BUTTON, SEARCH_PANEL } from './blocks-header-styles'
import type { BlocksMenuLink } from './blocks-menu'
import BlocksSearchIdeas from './blocks-search-ideas'
import BlocksSearchResults from './blocks-search-results'

type BlocksSearchPanelProps = {
  id?: string | undefined
  placeholder: string
  /** Searches offered before the shopper types. */
  popular: string[]
  /** A menu whose links are offered as brands. */
  brands: BlocksMenuLink[]
  /** The collection whose products are offered. */
  collection: string
}

const copy = blocksHeaderContent.search

/**
 * A header's search button that opens a panel over the page: a big search box, ideas before the
 * shopper types (popular searches, brands, products, collections) and products as they type.
 * Enter goes to the search page; Escape or a click outside closes it.
 */
export default function BlocksSearchPanel({
  id,
  placeholder,
  popular,
  brands,
  collection,
}: BlocksSearchPanelProps) {
  // Hooks
  const dialogRef = useRef<HTMLDialogElement>(null)
  // The panel's contents are drawn from the first time it opens.
  const [opened, setOpened] = useState(false)
  const [term, setTerm] = useState('')

  // Event handlers
  const handleOpen = () => {
    setOpened(true)
    dialogRef.current?.showModal()
  }
  const handleClose = () => dialogRef.current?.close()
  const handleType = (event: ChangeEvent<HTMLInputElement>) => setTerm(event.currentTarget.value)
  const handleBackdrop = (event: MouseEvent<HTMLDialogElement>) => {
    if (event.target !== event.currentTarget) return
    const box = event.currentTarget.getBoundingClientRect()
    const { clientX: x, clientY: y } = event
    if (x < box.left || x > box.right || y < box.top || y > box.bottom) handleClose()
  }

  // Render logic
  const typed = term.trim()

  return (
    <div data-block-id={id} className="shrink-0">
      <button
        type="button"
        onClick={handleOpen}
        aria-label={copy.label}
        aria-haspopup="dialog"
        className={HEADER_BUTTON}
      >
        <Icon name="search" size={22} />
      </button>
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: Escape already closes a modal dialog. */}
      <dialog
        ref={dialogRef}
        aria-label={copy.label}
        onClick={handleBackdrop}
        className={SEARCH_PANEL.dialog}
      >
        {/* biome-ignore lint/a11y/useSemanticElements: `<search>` is not in every browser yet. */}
        <form role="search" action="/search" className={SEARCH_PANEL.form}>
          {/* Not `type="search"`: there the first Escape only empties the box. */}
          <input
            type="text"
            enterKeyHint="search"
            name="q"
            value={term}
            onChange={handleType}
            placeholder={placeholder || copy.placeholder}
            aria-label={copy.label}
            autoComplete="off"
            className={SEARCH_PANEL.input}
          />
          <button
            type="button"
            onClick={handleClose}
            aria-label={copy.close}
            className={cx(HEADER_BUTTON, SEARCH_PANEL.close)}
          >
            <Icon name="close" size={18} />
          </button>
        </form>
        <div className={SEARCH_PANEL.body}>
          {typed.length > 1 ? (
            <BlocksSearchResults term={typed} />
          ) : opened ? (
            <BlocksSearchIdeas popular={popular} brands={brands} collection={collection} />
          ) : null}
        </div>
      </dialog>
    </div>
  )
}
