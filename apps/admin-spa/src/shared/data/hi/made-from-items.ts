import { madeFromContent } from '@/data/made-from-items'
import { translation } from '@/lib/i18n'

export default [
  translation(madeFromContent, {
    heading: 'दूसरे आइटम से बना',
    help: 'इस वेरिएंट को बंडल या किट की तरह बेचें। हर बिक्री नीचे दिए आइटम उनके अपने स्टॉक से लेती है, इसलिए यह उतना ही बिकता है जितना हर आइटम पूरा कर सके। इसकी कीमत अपनी रहती है।',
    addItem: 'आइटम जोड़ें',
    search: 'प्रोडक्ट या SKU खोजें',
    quantity: 'मात्रा',
    remove: 'आइटम हटाएं',
    missing: 'हटाया गया आइटम',
    save: 'आइटम सेव करें',
    saved: 'आइटम सेव हो गए',
    failed: 'आइटम सेव नहीं हुए',
    empty: 'यह दूसरे आइटम से नहीं बना, इसलिए इसका अपना स्टॉक रहता है।',
    item: (label, quantity) => `${label} ×${quantity}`,
    madeFrom: (items) => `इनसे बना: ${items}।`,
    canSell: (n) => `अभी ${n} बेच सकते हैं।`,
    usedIn: 'इनमें इस्तेमाल:',
    usedInHelp: 'इस वेरिएंट को बेचने से उन बंडलों की बिक्री घटती है, इसलिए इसका अपना स्टॉक रहता है।',
    badQuantity: 'मात्रा 1 से 10,000 तक की पूरी संख्या हो।',
    tooMany: 'एक वेरिएंट ज़्यादा से ज़्यादा 20 आइटम से बन सकता है।',
  }),
]
