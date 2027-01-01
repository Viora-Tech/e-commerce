/** Hashtag text rules shared by the hashtag chip input and the Social posting app. */

/** "#Gaming Mouse!" → "GamingMouse": letters, digits and underscores only, no "#". */
export function cleanHashtag(raw: string): string {
  return raw.replace(/^#+/, '').replace(/[^\p{L}\p{N}_]/gu, '')
}

/** Splits typed or pasted text into clean tags (space, comma, newline or "#" between them). */
export const splitHashtags = (text: string) =>
  text
    .split(/[\s,#]+/)
    .map(cleanHashtag)
    .filter(Boolean)
