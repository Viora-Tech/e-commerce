import type { Ctx } from './kit'

type Picture = { url?: string; src?: string; alt?: string }

/** The theme's logo and its dark mode one, as a Logo block's pictures. */
export function themeLogo({ setting }: Ctx) {
  const picture = (key: string) => {
    const value = setting(key) as Picture | string | undefined
    const url = typeof value === 'string' ? value : (value?.url ?? value?.src ?? '')
    if (url.startsWith('shopify:')) throw new Error(`convert: ${key} is not copied into Files`)
    return { url, alt: '' }
  }
  return { image: picture('logo'), darkImage: picture('logo_dark') }
}
