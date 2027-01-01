/**
 * Theme settings in Customize's undo history. Puck's history keeps the whole editor state (page
 * and `ui`) per step, so each Theme settings edit is written into `ui.themeSettings` as a step of
 * its own; undo and redo then bring back the settings of that step, in the same order as page
 * edits (`theme-settings-history.tsx` does the syncing). A step from before the first settings
 * edit has none: it means the settings the editor opened with. Pure.
 */
import type { Theme } from '@commerce/core/theme'

/** The settings a history step stands for. */
export function settingsInStep(inStep: Theme | undefined, opened: Theme): Theme {
  return inStep ?? opened
}

/** Same settings, by value (the editor builds a fresh object on every edit). */
export function sameSettings(a: Theme | undefined, b: Theme | undefined): boolean {
  return a === b || JSON.stringify(a) === JSON.stringify(b)
}

/** Reads the settings a Puck `ui` carries; anything else is none. */
export function themeSettingsOf(ui: unknown): Theme | undefined {
  if (typeof ui !== 'object' || ui === null) return undefined
  const value = (ui as { themeSettings?: unknown }).themeSettings
  return typeof value === 'object' && value !== null ? (value as Theme) : undefined
}
