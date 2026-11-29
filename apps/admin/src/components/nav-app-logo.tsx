import { APP_ICONS, APP_LOGOS } from '@commerce/core/app-logos'
import type { LucideIcon } from '@commerce/ui/icons'

type NavAppLogoProps = {
  /** The plugin id: picks the app's own icon or its third-party logo (`@commerce/core/app-logos`). */
  id: string
  /** Drawn instead when the app has no logo file yet. */
  fallback: LucideIcon
  className?: string | undefined
}

/**
 * An app's own coloured logo on its sidebar row (owner, 29 Nov 2026), the same files the App
 * Store and Installed apps draw. The 1rem box matches the line icons so every label lines up;
 * the 1.125rem logo spills 0.0625rem each side.
 */
export default function NavAppLogo({ id, fallback: Fallback, className }: NavAppLogoProps) {
  // Render logic
  const own = APP_ICONS[id]
  const brand = APP_LOGOS[id]

  if (!own && !brand) return <Fallback className={className} />

  return (
    <span aria-hidden="true" className="flex size-4 shrink-0 items-center justify-center">
      {own ? (
        // biome-ignore lint/performance/noImgElement: fixed local icon files, not content
        <img
          src={own}
          alt=""
          className="size-4.5 max-w-none rounded-[0.3125rem] dark:ring-1 dark:ring-white/15"
        />
      ) : (
        <span className="flex size-4.5 shrink-0 items-center justify-center overflow-hidden rounded-[0.3125rem] border border-border bg-white">
          {/* biome-ignore lint/performance/noImgElement: fixed local brand assets, not content */}
          <img src={brand} alt="" className="size-3.5 object-contain" />
        </span>
      )}
    </span>
  )
}
