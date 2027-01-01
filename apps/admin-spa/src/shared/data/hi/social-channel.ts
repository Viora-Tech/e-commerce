import { socialChannelContent } from '@/data/social-channel'
import { translation } from '@/lib/i18n'

export default [
  translation(socialChannelContent, {
    section: 'सोशल मीडिया',
    more: 'और विकल्प',
    menu: {
      readiness: 'कैटलॉग की तैयारी',
      manage: 'कनेक्शन मैनेज करें',
      request: 'रिक्वेस्ट देखें',
    },
    setup: {
      heading: (name) => `${name} सेट अप करें`,
      products: {
        title: 'हर प्रोडक्ट को मंज़ूरी दिलाएँ',
        body: (n) =>
          n === 0
            ? 'आपके कैटलॉग में कोई कमी नहीं मिली।'
            : `पहले सिंक से पहले ${n} कमियाँ ठीक करनी हैं।`,
        action: 'देखें',
      },
      connect: {
        title: (partner) => `अपना ${partner} अकाउंट जोड़ें`,
        body: (partner) => `${partner} से साइन इन करें और चुनें कि वह क्या देख सकता है।`,
        done: 'जुड़ गया। पार्टनर की मंज़ूरी का इंतज़ार है।',
        action: 'जोड़ें',
      },
      share: {
        title: 'अपना कैटलॉग शेयर करें',
        body: (n) => `अकाउंट मंज़ूर होते ही आपके ${n} चालू प्रोडक्ट सिंक हो जाएँगे।`,
      },
    },
    performance: 'पिछले 30 दिन',
    about: 'जानकारी',
  }),
]
