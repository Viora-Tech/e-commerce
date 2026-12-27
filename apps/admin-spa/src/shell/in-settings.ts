import { type ComponentType, createElement, type ReactElement } from 'react'
import SettingsLayout from '@/app/(admin)/settings/layout'

/**
 * A Settings page inside the Settings frame: what the Next `settings/layout.tsx` does for every
 * page below it. Routes are `.ts` files, so the frame is put around the page component here.
 */
export function inSettings(Page: ComponentType): () => ReactElement {
  return function SettingsRoutePage() {
    return createElement(SettingsLayout, null, createElement(Page))
  }
}
