/** SOURCE OF TRUTH: Social posting caption style and template — WHAT: the caption style an automation keeps (AI or template, tone, emoji, hashtags, price, call to action), the template caption used when AI is off, used up or its answer fails the guard, and how AI and template captions are merged per network / WHY: automations never stop on AI, and a template caption only says what the store itself says */
import { z } from 'zod'
import { CAPTION_LIMITS } from './limits'
import type { SocialNetwork } from './schema'

/** Kept in `social_automation.caption_style`; each field falls back on its own. */
export const CaptionStyleSchema = z.object({
  mode: z.enum(['ai', 'template']).catch('ai'),
  tone: z.enum(['friendly', 'playful', 'premium', 'informative']).catch('friendly'),
  emoji: z.enum(['none', 'few', 'many']).catch('few'),
  hashtagCount: z.number().int().min(0).max(30).catch(8),
  includePrice: z.boolean().catch(false),
  cta: z.string().trim().max(40).catch(''),
})
export type CaptionStyle = z.infer<typeof CaptionStyleSchema>

export function parseCaptionStyle(raw: unknown): CaptionStyle {
  const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  return CaptionStyleSchema.parse({
    mode: o.mode,
    tone: o.tone,
    emoji: o.emoji,
    hashtagCount: o.hashtagCount,
    includePrice: o.includePrice,
    cta: o.cta,
  })
}

export type TemplateFacts = {
  title: string
  storeName: string
  collection: string | null
  pricePaise: number | null
  includePrice: boolean
  cta: string
  language: 'en' | 'hi' | 'hinglish'
}

const rupees = (paise: number) => `₹${(paise / 100).toLocaleString('en-IN')}`

const LINES: Record<TemplateFacts['language'], { now: string; cta: string }> = {
  en: { now: 'now in store', cta: 'Shop now' },
  hi: { now: 'अब स्टोर में', cta: 'अभी खरीदें' },
  hinglish: { now: 'ab store mein', cta: 'Abhi shop karein' },
}

/**
 * "{title}, now in store. {price}. {cta}". Never more than the store's own facts; the link or
 * "link in bio" line and the hashtags are added by `composeCaption` when it is sent.
 */
export function templateCaption(network: SocialNetwork, facts: TemplateFacts): string {
  const words = LINES[facts.language]
  const price = facts.includePrice && facts.pricePaise ? `${rupees(facts.pricePaise)}.` : ''
  const cta = facts.cta || words.cta
  const text = [`${facts.title.trim()}, ${words.now}.`, price, `${cta}.`].filter(Boolean).join(' ')
  const max = network === 'x' ? 200 : CAPTION_LIMITS[network].chars
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text
}

/** The store's name and the collection as hashtags, after the merchant's default ones. */
export function templateHashtags(
  facts: Pick<TemplateFacts, 'storeName' | 'collection'>,
  defaults: readonly string[],
  max: number,
): string[] {
  const tag = (s: string) => s.replace(/[^\p{L}\p{N}_]/gu, '')
  const all = [...defaults, tag(facts.storeName), facts.collection ? tag(facts.collection) : '']
  const seen = new Set<string>()
  return all
    .map((t) => t.replace(/^#+/, '').trim())
    .filter((t) => t && !seen.has(t.toLowerCase()) && seen.add(t.toLowerCase()))
    .slice(0, max)
}

export type MergedCaptions = {
  captions: Record<SocialNetwork, string>
  hashtags: string[]
  /** True when at least one network kept an AI caption. */
  aiWritten: boolean
}

/**
 * Per network: the AI caption when it passed the guard, else the template. Hashtags: the
 * merchant's defaults first, then the AI's (or the template's), at most `max`.
 */
export function mergeCaptions(
  networks: readonly SocialNetwork[],
  ai: { captions: Partial<Record<SocialNetwork, string>>; hashtags: string[] } | null,
  facts: TemplateFacts,
  defaults: readonly string[],
  max: number,
): MergedCaptions {
  const captions = {} as Record<SocialNetwork, string>
  let aiWritten = false
  for (const network of networks) {
    const written = ai?.captions[network]
    if (written) aiWritten = true
    captions[network] = written ?? templateCaption(network, facts)
  }
  const fromAi = ai?.hashtags.length ? ai.hashtags : null
  const hashtags = fromAi
    ? templateHashtags({ storeName: '', collection: null }, [...defaults, ...fromAi], max)
    : templateHashtags(facts, defaults, max)
  return { captions, hashtags, aiWritten }
}
