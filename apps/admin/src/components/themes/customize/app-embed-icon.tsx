'use client'

import { appIcon } from '@/apps/app-icons'

type AppEmbedIconProps = {
  /** The app's icon name, as its App Store tile uses (`appIcon`). */
  name: string | undefined
}

/** An app's icon on its tile in the App embeds panel (Figma 1234:163): every row starts with one. */
export default function AppEmbedIcon({ name }: AppEmbedIconProps) {
  // Render logic
  const Icon = appIcon(name)

  return (
    <span
      aria-hidden
      className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground [&_svg]:size-4"
    >
      <Icon />
    </span>
  )
}
