import { Archivo, Chakra_Petch, Geist } from 'next/font/google'

/*
 * The Year recap's three faces (Figma "Year recap 2026", "7 · Redesign samples"): Archivo Black
 * Italic for the big numbers and headings, Chakra Petch for the spaced caps labels, Geist for the
 * words. Only the recap page loads them.
 */
const display = Archivo({
  subsets: ['latin'],
  weight: ['900'],
  style: ['italic'],
  variable: '--font-recap-archivo',
  display: 'swap',
})

const label = Chakra_Petch({
  subsets: ['latin'],
  weight: ['600', '700'],
  variable: '--font-recap-chakra',
  display: 'swap',
})

const body = Geist({
  subsets: ['latin'],
  weight: ['400', '500'],
  variable: '--font-recap-geist',
  display: 'swap',
})

export const recapFontVariables = `${display.variable} ${label.variable} ${body.variable}`
