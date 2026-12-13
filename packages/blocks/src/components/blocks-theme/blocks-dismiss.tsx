'use client'

import { useEffect, useRef } from 'react'
import { blocksSectionsContent as copy } from '../../data/blocks-theme-sections'
import Icon from '../icon'
import { BK } from './blocks-theme-styles'

export type BlocksDismissProps = {
  /** The section's id: a closed bar stays closed for the rest of the visit. */
  sectionId: string
  /** In the theme editor the button is drawn but never hides the section. */
  editing?: boolean | undefined
}

const keyOf = (id: string) => `bk-dismissed:${id}`

/** Hides the section it sits in (`data-dismissible`) for the rest of the shopper's visit. */
export default function BlocksDismiss({ sectionId, editing }: BlocksDismissProps) {
  // Hooks
  const ref = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (editing) return
    const root = ref.current?.closest<HTMLElement>('[data-dismissible]')
    if (root && sessionStorage.getItem(keyOf(sectionId)) === '1') root.hidden = true
  }, [editing, sectionId])

  // Event handlers
  const handleClick = () => {
    if (editing) return
    const root = ref.current?.closest<HTMLElement>('[data-dismissible]')
    if (root) root.hidden = true
    sessionStorage.setItem(keyOf(sectionId), '1')
  }

  // Render logic
  return (
    <button
      ref={ref}
      type="button"
      onClick={handleClick}
      aria-label={copy.dismiss}
      title={copy.dismiss}
      className={`absolute top-1/2 right-3 flex size-8 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full border-0! bg-transparent! text-(--foreground)! opacity-80 hover:opacity-100 ${BK.focus}`}
    >
      <Icon name="close" size={16} />
    </button>
  )
}
