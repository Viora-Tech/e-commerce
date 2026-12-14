/**
 * Colour text typed into a block's colour override (`customize-colour-field.tsx`): "1f1f21" and
 * "#1f1f21" become "#1F1F21", an empty box means "use the theme's colour" (''), anything else is
 * not a colour yet (null). Pure.
 */
const HEX = /^#[0-9a-fA-F]{6}$/

export function normaliseHex(text: string): string | null {
  const t = text.trim()
  if (t === '') return ''
  const withHash = t.startsWith('#') ? t : `#${t}`
  return HEX.test(withHash) ? withHash.toUpperCase() : null
}

/** A colour as hue (0–360), saturation and value (0–1): what the picker's square and strip move. */
export type Hsv = { h: number; s: number; v: number }

/** `#RRGGBB` to HSV; anything else reads as black. */
export function hexToHsv(hex: string): Hsv {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim())
  const n = m?.[1] ? Number.parseInt(m[1], 16) : 0
  const r = ((n >> 16) & 255) / 255
  const g = ((n >> 8) & 255) / 255
  const b = (n & 255) / 255
  const max = Math.max(r, g, b)
  const d = max - Math.min(r, g, b)
  let h = 0
  if (d > 0) {
    if (max === r) h = ((g - b) / d) % 6
    else if (max === g) h = (b - r) / d + 2
    else h = (r - g) / d + 4
    h *= 60
    if (h < 0) h += 360
  }
  return { h, s: max === 0 ? 0 : d / max, v: max }
}

/** HSV to `#RRGGBB` (upper case). */
export function hsvToHex({ h, s, v }: Hsv): string {
  const f = (k: number) => {
    const x = (k + h / 60) % 6
    return v - v * s * Math.max(0, Math.min(x, 4 - x, 1))
  }
  const to = (c: number) =>
    Math.round(c * 255)
      .toString(16)
      .padStart(2, '0')
  return `#${to(f(5))}${to(f(3))}${to(f(1))}`.toUpperCase()
}
