import { checkoutPhoneCodeContent } from '@/data/checkout-phone-code'
import { translation } from '@/lib/i18n'

export default [
  translation(checkoutPhoneCodeContent, {
    label: 'फ़ोन कोड से पता भरें',
    hint: 'ग्राहक पहले मोबाइल नंबर डालते हैं और उन्हें एक कोड मिलता है। सही कोड डालने पर आपकी दुकान के पिछले ऑर्डर का पता भर जाता है। कोड के बिना भी कोई भी आगे बढ़ सकता है, और इससे साइन इन नहीं होता।',
    cost: 'हर कोड एक पेड मैसेज है: इसका पैसा WhatsApp या आपकी SMS कंपनी आपसे लेती है।',
    cannotSend: {
      notConnected:
        'आपकी दुकान अभी कोड नहीं भेज सकती, इसलिए चेकआउट पहले जैसा ही रहेगा। WhatsApp जोड़ें या कोई SMS ऐप लगाएँ।',
      noTemplate:
        'WhatsApp जुड़ा है, पर Meta ने साइन इन कोड वाला मैसेज अभी मंज़ूर नहीं किया है, इसलिए चेकआउट पहले जैसा ही रहेगा। WhatsApp Manager में login_code नाम का Authentication टेम्पलेट जोड़ें, उसी भाषा में जिसमें आपके बाकी टेम्पलेट हैं।',
    },
    accountRequired:
      'आपकी दुकान में ऑर्डर से पहले साइन इन ज़रूरी है, इसलिए यह कोड इस्तेमाल नहीं होता। इसे चलाने के लिए गेस्ट चेकआउट चालू करें।',
    unknown: 'पता नहीं चल पाया कि आपकी दुकान कोड भेज सकती है या नहीं। पेज दोबारा खोलकर देखें।',
    openWhatsapp: 'WhatsApp खोलें',
    openAccounts: 'ग्राहक खाते खोलें',
  }),
]
