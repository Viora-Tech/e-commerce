import { cartUpsellStickyContent } from '@/data/cart-upsell-sticky'
import { translation } from '@/lib/i18n'

export default [
  translation(cartUpsellStickyContent, {
    title: 'स्टिकी कार्ट',
    back: 'कार्ट ड्रॉअर',
    loadFailed: 'स्टिकी कार्ट लोड नहीं हो सका',
    saved: 'स्टिकी कार्ट सेव हो गया',
    failed: 'सेव नहीं हुआ। फिर से कोशिश करें।',
    enabled: 'स्टिकी कार्ट बटन चालू',
    disabled: 'स्टिकी कार्ट बटन बंद',
    save: 'सेव करें',
    design: {
      title: 'बटन डिज़ाइन',
      intro: 'एक गोल कार्ट बटन जो स्क्रॉल करते समय कोने में रहता है। इससे कार्ट खुलता है।',
      icon: 'कार्ट आइकन',
      icons: { bag: 'बैग', basket: 'टोकरी', cart: 'कार्ट' },
      colours: 'रंग आपकी थीम के बटन से आते हैं, ताकि बटन आपके स्टोर से मेल खाए।',
      position: 'जगह',
      positions: { bottomRight: 'नीचे दाएँ', bottomLeft: 'नीचे बाएँ' },
      devices: 'डिवाइस',
      deviceOptions: {
        all: 'सभी डिवाइस पर दिखाएँ',
        desktop: 'सिर्फ़ कंप्यूटर',
        mobile: 'सिर्फ़ फ़ोन',
      },
      pages: 'कहाँ दिखाएँ',
      pageOptions: {
        all: 'हर पेज',
        shopping: 'प्रोडक्ट और कलेक्शन पेज',
        notHome: 'होम पेज के सिवा हर पेज',
      },
      showCount: 'आइटम की गिनती दिखाएँ',
    },
    css: {
      title: 'कस्टम CSS',
      help: 'नियम सिर्फ़ बटन पर लगते हैं (.cu-sticky)। Imports और url() हटा दिए जाते हैं।',
    },
    preview: {
      label: 'प्रीव्यू',
      cart: 'कार्ट खोलें',
    },
  }),
]
