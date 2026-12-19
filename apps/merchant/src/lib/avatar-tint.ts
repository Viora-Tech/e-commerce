import type { Scheme } from './palette'

type Tint = { box: string; word: string }

/* Figma V2 avatar pairs, and the same hues for dark mode. Every pair reads at 4.5:1 or more. */
const TINTS: Record<Scheme, Tint[]> = {
  light: [
    { box: '#e7e2f6', word: '#4c3d8f' },
    { box: '#ddebfa', word: '#1e4f8a' },
    { box: '#f9dde6', word: '#9d174d' },
    { box: '#dcf3e6', word: '#166534' },
    { box: '#fbe4d6', word: '#9a3f12' },
  ],
  dark: [
    { box: '#2c2740', word: '#c4b5fd' },
    { box: '#1c2b40', word: '#93c5fd' },
    { box: '#3b1f2c', word: '#f9a8d4' },
    { box: '#18301f', word: '#86efac' },
    { box: '#3a2417', word: '#fdba74' },
  ],
}

/** The same person always gets the same colour: picked from the letters of the name. */
export function avatarTint(name: string, scheme: Scheme): Tint {
  let sum = 0
  for (const ch of name) sum = (sum * 31 + (ch.codePointAt(0) ?? 0)) >>> 0
  const set = TINTS[scheme]
  return set[sum % set.length] ?? { box: '#ebebe8', word: '#525252' }
}
