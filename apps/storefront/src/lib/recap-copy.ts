import { recapContentHi } from '@/data/hi/recap'
import { type RecapContent, recapContent } from '@/data/recap'

/** The recap page's words in the market's language: Hindi or English. */
export const recapCopy = (locale: string | null | undefined): RecapContent =>
  locale === 'hi' ? recapContentHi : recapContent
