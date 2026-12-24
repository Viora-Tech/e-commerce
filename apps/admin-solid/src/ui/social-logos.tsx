import {
  DiscordIcon,
  Facebook01Icon,
  GoogleIcon,
  InstagramIcon,
  NewTwitterIcon,
  WhatsappIcon,
  YoutubeIcon,
} from '@hugeicons/core-free-icons'
import { defineIcon } from './icon'

/*
 * Stand-ins for packages/ui/src/brand/social-logos.tsx (React, full-colour brand marks), which
 * packages/ui/src/icons.tsx re-exports. The Orders screens never draw them; if a later Solid
 * screen does, port the real marks then. Line glyphs keep the names working meanwhile.
 */
export const FacebookLogo = defineIcon(Facebook01Icon, 'FacebookLogo')
export const InstagramLogo = defineIcon(InstagramIcon, 'InstagramLogo')
export const WhatsappLogo = defineIcon(WhatsappIcon, 'WhatsappLogo')
export const YoutubeLogo = defineIcon(YoutubeIcon, 'YoutubeLogo')
export const XLogo = defineIcon(NewTwitterIcon, 'XLogo')
export const DiscordLogo = defineIcon(DiscordIcon, 'DiscordLogo')
export const GoogleLogo = defineIcon(GoogleIcon, 'GoogleLogo')
