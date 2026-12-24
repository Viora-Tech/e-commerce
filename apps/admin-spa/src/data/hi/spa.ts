import { translation } from '@/lib/i18n'
import { spaContent } from '../spa'

/** Hindi for the SPA's own screens. */
export const spaHi = translation(spaContent, {
  notMoved: {
    heading: 'यह पेज अभी नहीं आया है',
    body: 'नए एडमिन में अभी सिर्फ़ ऑर्डर हैं। यह पेज मौजूदा एडमिन में खोलें।',
    open: 'मौजूदा एडमिन में खोलें',
  },
})
