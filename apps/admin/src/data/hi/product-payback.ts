import { productPaybackContent } from '@/data/product-payback'
import { translation } from '@/lib/i18n'

export default [
  translation(productPaybackContent, {
    cards: {
      invested: 'स्टॉक में लगाया',
      investedNote: 'परचेज़ ऑर्डर पर आया हर नग, लैंडेड लागत पर',
      back: 'वापस कमाया',
      backNote: 'पेमेंट फ़ीस, डिलीवरी, पैकिंग और RTO के बाद की बिक्री',
      payback: 'पेबैक',
      paybackNote: 'वापस कमाया ÷ स्टॉक में लगाया',
      businessPaidBack: 'बिज़नेस का पैसा वापस आ गया',
      unsold: 'बिना बिके स्टॉक में पैसा',
      unsoldNote: 'हाथ में नग × उनकी लागत',
    },
    filters: {
      label: 'प्रोडक्ट दिखाएं',
      all: 'सभी',
      paid: 'पैसा वापस',
      notYet: 'अभी नहीं',
      slow: 'धीमे',
    },
    columns: {
      product: 'प्रोडक्ट',
      bought: 'खरीदे',
      sold: 'बिके',
      left: 'बचे',
      putIn: 'लगाया',
      back: 'वापस',
      profit: 'अब तक मुनाफ़ा',
      payback: 'पेबैक',
      status: 'स्थिति',
    },
    sortBy: (column) => `${column} से क्रम लगाएं`,
    paidBack: 'पैसा वापस',
    paidBackHelp: 'बचा हुआ स्टॉक पूरा मुनाफ़ा है',
    slow: 'धीमा',
    slowHelp: 'स्टॉक बचा है और पिछले 30 दिन में कोई बिक्री नहीं',
    estimated: 'अनुमान',
    estimatedHelp: 'अभी परचेज़ ऑर्डर या लैंडेड लागत नहीं, इसलिए वेरिएंट की लागत ली गई',
    noPutIn: '-',
    empty: 'इस फ़िल्टर में कोई प्रोडक्ट नहीं।',
    allTime: 'अब तक का हिसाब: आपके परचेज़ ऑर्डर, स्टॉक और हर ऑर्डर से।',
  }),
]
