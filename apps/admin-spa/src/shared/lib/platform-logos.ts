import type { SocialPlatform } from '@commerce/core/theme'
import {
  DiscordLogo,
  FacebookLogo,
  InstagramLogo,
  WhatsappLogo,
  XLogo,
  YoutubeLogo,
} from '@commerce/ui/icons'

/** Each social network's own mark, for the rows that name it (Layers, Theme settings). */
export const PLATFORM_LOGOS: Record<SocialPlatform, typeof InstagramLogo> = {
  instagram: InstagramLogo,
  youtube: YoutubeLogo,
  whatsapp: WhatsappLogo,
  twitter: XLogo,
  facebook: FacebookLogo,
  discord: DiscordLogo,
}
