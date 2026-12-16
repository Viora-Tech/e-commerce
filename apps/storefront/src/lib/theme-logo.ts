import type { Theme } from '@commerce/core/theme'
import { mediaByUrl } from './media-lookup'
import { heightForWidth } from './section-images'
import { storeRead } from './store-cache'

/** The theme's second logo, shown on dark pages while the store has dark mode on. */
export const darkLogoUrl = (theme: Theme): string | undefined =>
  theme.darkMode.enabled ? theme.brand.logoDark?.url : undefined

/**
 * The theme's logo as the header and footer draw it, with the height its file's own shape gives at
 * the set width, so the header keeps its place before the picture loads. Null without one.
 */
export async function themeLogo(storeId: string, theme: Theme) {
  const { logo, logoWidth } = theme.brand
  if (!logo) return null
  const media = await storeRead(storeId, `media|${logo.url}`, (tx) => mediaByUrl(tx, [logo.url]))
  return {
    url: logo.url,
    width: logoWidth,
    height: heightForWidth(media.get(logo.url), logoWidth),
    darkUrl: darkLogoUrl(theme),
  }
}
