import type { Ctx } from './kit'

type Profile = { platform: 'instagram' | 'twitter' | 'discord' | 'youtube'; url: string }

/** The theme settings' social addresses, in the order the theme draws them. */
export const socialLinks = ({ setting }: Ctx): Profile[] =>
  (['instagram', 'twitter', 'discord', 'youtube'] as const).flatMap((platform) => {
    const url = setting(`social_${platform}`)
    return typeof url === 'string' && url.trim() ? [{ platform, url: url.trim() }] : []
  })
