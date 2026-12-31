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
    autoGift: {
      label: 'फ़्री गिफ़्ट अपने आप जोड़ें',
      help: 'कार्ट गिफ़्ट टियर तक पहुँचते ही गिफ़्ट ₹0 में जुड़ जाता है और ग्राहक उसका विकल्प चुन सकता है। कार्ट टियर से नीचे आए तो गिफ़्ट हट जाता है। ग्राहक ख़ुद हटाए तो दोबारा नहीं जुड़ता।',
    },
  }),
]
