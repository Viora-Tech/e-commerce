import { contractSignContent } from '@/data/contract-sign'
import { contractSignContentHi } from '@/data/hi/contract-sign'

/** The signing page's words in the market's language: Hindi or English. */
export const contractCopy = (locale: string | null | undefined): typeof contractSignContent =>
  locale === 'hi' ? contractSignContentHi : contractSignContent
