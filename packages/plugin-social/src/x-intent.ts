/** SOURCE OF TRUTH: the free "Post to X" link — WHAT: X's web intent (x.com/intent/post) filled with a post's caption, hashtags and product link, cut to fit X's 280 characters / WHY: posting to X through the API costs the app owner per post, so by default the merchant taps Post on X themselves */

/** X counts every link as 23 characters, whatever its length (t.co wrapping). */
export const X_URL_CHARS = 23
/** X's limit for one post. */
export const X_POST_CHARS = 280

const INTENT = 'https://x.com/intent/post'

/** Characters as X counts most text: one per code point (emoji and Indian scripts included). */
const length = (s: string) => [...s].length

const cut = (s: string, room: number) => {
  if (length(s) <= room) return s
  if (room <= 1) return ''
  return `${[...s]
    .slice(0, room - 1)
    .join('')
    .trimEnd()}…`
}

/**
 * The words that go in the box: the caption, then the hashtags on their own line. The caption is
 * cut (ending "…") so text, hashtags and the link fit 280; hashtags that still do not fit are
 * dropped from the end.
 */
export function xIntentText(input: {
  caption: string
  hashtags: readonly string[]
  url?: string | null | undefined
}): string {
  const room = X_POST_CHARS - (input.url ? X_URL_CHARS + 1 : 0)
  const tags = [...new Set(input.hashtags.map((t) => `#${t.replace(/^#+/, '')}`))].filter(
    (t) => t.length > 1,
  )
  // Hashtags first take the room they need (at most half), the caption gets the rest.
  const kept: string[] = []
  for (const t of tags) {
    const line = [...kept, t].join(' ')
    if (length(line) > room / 2) break
    kept.push(t)
  }
  const tagLine = kept.join(' ')
  const caption = input.caption.trim()
  const captionRoom = room - (tagLine ? length(tagLine) + (caption ? 2 : 0) : 0)
  return [cut(caption, captionRoom), tagLine].filter(Boolean).join('\n\n')
}

/** x.com/intent/post?text=…&url=… for one post; the link shows as a card with its picture. */
export function xIntentUrl(input: {
  caption: string
  hashtags: readonly string[]
  url?: string | null | undefined
}): string {
  const params = new URLSearchParams({ text: xIntentText(input) })
  if (input.url) params.set('url', input.url)
  return `${INTENT}?${params.toString()}`
}
