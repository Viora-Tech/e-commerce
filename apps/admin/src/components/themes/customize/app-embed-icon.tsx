'use client'

import AppLogo from '@/components/apps/app-logo'
import { appEmbedIconName } from '@/lib/customize-app-embeds'

type AppEmbedIconProps = {
  /** The app the embed comes from (`inbox`, `emi-pay-later`, …). */
  appId: string
  size?: 20 | 28 | 32
}

/**
 * An app's real logo on its App embeds row (Figma 1234:163; owner, 6 Dec: "add real logo"): the
 * same tile the Apps list and the app's own pages show (`AppLogo`), not a line icon.
 */
export default function AppEmbedIcon({ appId, size = 28 }: AppEmbedIconProps) {
  // Render logic
  return <AppLogo id={appId} icon={appEmbedIconName(appId) ?? null} size={size} />
}
