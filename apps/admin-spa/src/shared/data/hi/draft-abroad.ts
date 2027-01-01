import { draftAbroadContent } from '@/data/draft-abroad'
import { translation } from '@/lib/i18n'

export default [
  translation(draftAbroadContent, {
    address: {
      country: 'देश/क्षेत्र',
      countrySearch: 'देश खोजें',
      countryNone: 'कोई देश नहीं मिला',
      soldIn: 'आपके मार्केट में बिकने वाले',
      otherCountries: 'दूसरे देश',
      region: 'राज्य, प्रांत या क्षेत्र',
      regionPlaceholder: 'राज्य या प्रांत चुनें',
      regionOptional: 'राज्य या क्षेत्र (वैकल्पिक)',
      postcode: 'पोस्टल/ZIP कोड',
      postcodeOptional: 'पोस्टल कोड (वैकल्पिक)',
      phone: 'फ़ोन (देश कोड के साथ)',
    },
    market: {
      label: 'मार्केट',
      loading: 'मार्केट ढूँढ रहे हैं…',
      sells: (name: string) => `${name} मार्केट के तहत बिकेगा`,
      currency: (currency: string) =>
        `कीमतें चेकआउट की तरह रुपये में ली जाती हैं। ग्राहक को ${currency} में दिखती हैं।`,
      approx: (amount: string) => `ग्राहक के लिए लगभग ${amount}`,
      none: (country: string) => `${country} में कोई मार्केट नहीं बेचता — Markets में एक बनाएँ`,
      noneHelp:
        'इनवॉइस भेजने या ड्राफ़्ट को ऑर्डर में बदलने के लिए यह देश किसी मार्केट में जोड़ें। चेकआउट भी यही मार्केट इस्तेमाल करता है।',
      create: 'मार्केट बनाएँ',
      unsold: (market: string) =>
        `इस ड्राफ़्ट के कुछ प्रोडक्ट ${market} में नहीं बिकते। उन्हें हटाएँ, या उसके कैटलॉग में जोड़ें।`,
    },
    actions: {
      noMarket: (country: string) => `${country} में कोई मार्केट नहीं बेचता`,
      notSold: 'कुछ प्रोडक्ट इस मार्केट में नहीं बिकते',
      codAbroad: 'भारत के बाहर के पतों पर कैश ऑन डिलीवरी नहीं है',
    },
    totals: {
      gstExport: 'GST 0% (एक्सपोर्ट)',
      gstExportNote: 'आपके LUT के तहत ज़ीरो-रेटेड',
      igstExport: (rate: number | null) =>
        rate === null ? 'IGST (एक्सपोर्ट)' : `IGST ${rate}% (एक्सपोर्ट)`,
      igstExportNote: 'एक्सपोर्ट पर भरा, बाद में वापस मिलेगा',
    },
    shipping: {
      rates: 'इस पते के रेट',
      loading: 'रेट ला रहे हैं…',
      custom: 'अपना रेट',
      none: 'इस पते के लिए कोई शिपिंग रेट नहीं है। अपना रेट डालें।',
      courierUnavailable: 'कूरियर ने इस पते का दाम नहीं दिया। अपना रेट डालें।',
      failed: 'रेट नहीं मिल पाए। अपना रेट डालें।',
      noAddress: 'रेट देखने के लिए शिपिंग पता पूरा करें।',
      days: (min: number, max: number) => (min === max ? `${min} दिन` : `${min}–${max} दिन`),
      viaCourier: 'कूरियर का अभी का दाम',
    },
  }),
]
