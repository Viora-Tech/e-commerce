import { Geist } from 'next/font/google'

/*
 * The Year recap's one face (Figma "Year recap 2026", "8 · Calm data style"): Geist, SemiBold for
 * the headlines, Regular and Medium for the words. Only the recap page loads it.
 */
const geist = Geist({
  subsets: ['latin'],
  weight: ['400', '500', '600'],
  variable: '--font-recap-geist',
  display: 'swap',
})

export const recapFontVariables = geist.variable
