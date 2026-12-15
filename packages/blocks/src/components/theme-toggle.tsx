'use client'

import { useState } from 'react'
import { themeToggleContent as copy, THEME_MODE_NEXT } from '../data/theme-toggle'
import { applyThemeMode } from '../theme-mode'
import type { ThemeMode } from '../types'
import Icon from './icon'

type ThemeToggleProps = {
  /** The mode the server rendered, from the visitor's cookie or the store default. */
  initial: ThemeMode
  /** Show the mode's name beside the icon (the footer instance). */
  withLabel?: boolean
  className?: string
}

const ICON: Record<ThemeMode, 'sun' | 'moon' | 'contrast'> = {
  light: 'sun',
  dark: 'moon',
  system: 'contrast',
}

export default function ThemeToggle({ initial, withLabel = false, className }: ThemeToggleProps) {
  // Hooks
  const [mode, setMode] = useState<ThemeMode>(initial)

  // Event handlers
  const handleCycle = () => {
    const next = THEME_MODE_NEXT[mode]
    setMode(next)
    applyThemeMode(next)
  }

  // Render logic
  const action = copy.action(copy.label[mode], copy.label[THEME_MODE_NEXT[mode]])

  return (
    <button
      type="button"
      onClick={handleCycle}
      aria-label={action}
      title={action}
      data-mode={mode}
      className={['theme-toggle', className].filter(Boolean).join(' ')}
    >
      {(Object.keys(ICON) as ThemeMode[]).map((m) => (
        <span
          key={m}
          className={`theme-toggle__icon theme-toggle__icon--${m}`}
          data-active={m === mode ? '' : undefined}
        >
          <Icon name={ICON[m]} size={22} />
        </span>
      ))}
      {withLabel ? <span className="theme-toggle__label">{copy.label[mode]}</span> : null}
    </button>
  )
}
