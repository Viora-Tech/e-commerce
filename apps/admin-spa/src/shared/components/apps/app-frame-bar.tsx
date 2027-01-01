import type { ReactNode } from 'react'
import AppFrameMenu from './app-frame-menu'
import AppLogo from './app-logo'

type AppFrameBarProps = {
  appId: string
  name: string
  icon: string | null
  settingsHref?: string | undefined
  /** The app's status pill and its one primary action, right of the bar before the "…". */
  actions?: ReactNode
}

/**
 * The slim bar over every app (Shopify's embedded-app title bar, owner 1 Dec 2026): the app's
 * icon and name on the left, its status pill and primary action on the right, then the "…" with
 * Manage app, Settings, Pin to sidebar and Uninstall. Runs edge to edge across the page gutter
 * and stays at the top while the page scrolls.
 */
export default function AppFrameBar({ appId, name, icon, settingsHref, actions }: AppFrameBarProps) {
  // Render logic
  return (
    <div
      data-app-frame-bar=""
      className="sticky top-0 z-20 -mx-4 -mt-4 flex h-12 shrink-0 items-center gap-3 border-b border-border bg-card px-4 md:-mx-6 md:-mt-5 md:px-5"
    >
      <AppLogo id={appId} icon={icon} size={28} className="size-6 rounded-md" />
      <span className="min-w-0 flex-1 truncate text-body font-medium text-foreground">{name}</span>
      {actions ? <div className="flex shrink-0 items-center gap-2">{actions}</div> : null}
      <AppFrameMenu appId={appId} name={name} settingsHref={settingsHref} />
    </div>
  )
}
