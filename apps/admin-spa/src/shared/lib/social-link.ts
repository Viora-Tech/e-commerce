import type { SocialPlatform } from '@commerce/core/theme'

/** Where each network keeps its profiles, in front of the name. WhatsApp goes by phone number. */
const PROFILE: Record<Exclude<SocialPlatform, 'whatsapp'>, string> = {
  instagram: 'https://www.instagram.com/',
  youtube: 'https://www.youtube.com/@',
  facebook: 'https://www.facebook.com/',
  twitter: 'https://x.com/',
  discord: 'https://discord.gg/',
}

const WHATSAPP = 'https://wa.me/'
const NAME = /^@?([\w.-]{2,60})$/

/**
 * What a merchant types for a network as the link the store opens: a full link as it is, one
 * without its "https://" completed, an "@name" turned into the profile's address, and a WhatsApp
 * number into a chat link (a bare 10-digit number is Indian). Null while it is none of these.
 */
export function socialUrl(platform: SocialPlatform, typed: string): string | null {
  const text = typed.trim()
  if (/^https?:\/\//i.test(text)) return /^https?:\/\/\S+\.\S+$/i.test(text) ? text : null
  if (platform === 'whatsapp' && /^\+?[\d\s()-]+$/.test(text)) {
    const digits = text.replace(/\D/g, '').replace(/^0+/, '')
    if (digits.length === 10 && !text.startsWith('+')) return `${WHATSAPP}91${digits}`
    return digits.length >= 8 && digits.length <= 15 ? `${WHATSAPP}${digits}` : null
  }
  // "youtube.com/@waimers": an address, only its "https://" missing.
  if (/^[\w-]+(\.[\w-]+)+\/\S+$/.test(text)) return `https://${text}`
  if (platform === 'whatsapp') return null
  const name = NAME.exec(text)?.[1]
  return name ? `${PROFILE[platform]}${name}` : null
}

/** A saved link the short way it can be typed again: "@waimers", "+91 98765 43210", or itself. */
export function socialText(platform: SocialPlatform, url: string): string {
  if (platform === 'whatsapp') {
    const digits = url.startsWith(WHATSAPP) ? url.slice(WHATSAPP.length) : ''
    const short = /^91\d{10}$/.test(digits)
      ? `+91 ${digits.slice(2, 7)} ${digits.slice(7)}`
      : `+${digits}`
    return /^\d+$/.test(digits) && socialUrl(platform, short) === url ? short : url
  }
  const base = PROFILE[platform]
  const name = url.startsWith(base) ? `@${url.slice(base.length)}` : ''
  return name && socialUrl(platform, name) === url ? name : url
}
