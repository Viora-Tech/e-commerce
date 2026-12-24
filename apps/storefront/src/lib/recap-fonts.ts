import { Archivo, Figtree } from 'next/font/google'

/*
 * The Year recap's two faces (Figma "Year recap 2026"): Figtree's heavy weights for the big
 * numbers and headings, Archivo for the words. Only the recap page loads them.
 */
const display = Figtree({
  subsets: ['latin'],
  weight: ['700', '800', '900'],
  variable: '--font-recap-figtree',
  display: 'swap',
})

const body = Archivo({
  subsets: ['latin'],
  weight: ['500', '600', '700'],
  variable: '--font-archivo',
  display: 'swap',
})

export const recapFontVariables = `${display.variable} ${body.variable}`
