import { cartUpsellIdeasContent } from '@/data/cart-upsell-ideas'
import { translation } from '@/lib/i18n'

export default [
  translation(cartUpsellIdeasContent, {
    gap: {
      label: 'अगला इनाम अनलॉक करने वाले आइटम सुझाएँ',
      help: 'जब तक इनाम नहीं मिला, स्टॉक में मौजूद वे आइटम पहले दिखते हैं जिनकी कीमत बची रकम पूरी कर दे, सबसे नज़दीकी कीमत पहले।',
      title: 'इनाम बाकी रहने पर हेडिंग',
      titleHelp: '{remaining} बची हुई रकम है, {reward} इनाम का नाम।',
    },
  }),
]
