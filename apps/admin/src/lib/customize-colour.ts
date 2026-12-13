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
