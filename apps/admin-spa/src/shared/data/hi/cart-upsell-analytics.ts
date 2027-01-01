import { cartUpsellAnalyticsContent } from '@/data/cart-upsell-analytics'
import { translation } from '@/lib/i18n'

export default [
  translation(cartUpsellAnalyticsContent, {
    title: 'एनालिटिक्स',
    back: 'कार्ट ड्रॉअर',
    loadFailed: 'एनालिटिक्स लोड नहीं हो सका।',
    exportFailed: 'CSV नहीं बन सकी।',
    download: 'CSV डाउनलोड करें',
    picker: {
      cart: 'कार्ट',
      test: 'टेस्ट',
      search: 'खोजें',
      overall: 'कुल',
      allCarts: 'सभी कार्ट',
      live: 'लाइव कार्ट',
      drafts: 'ड्राफ़्ट कार्ट',
      none: 'कोई नहीं',
      liveTests: 'चल रहे टेस्ट',
      pastTests: 'पुराने टेस्ट',
      noTests: 'अभी कोई टेस्ट नहीं। कार्ट पेज से A/B टेस्ट शुरू करें।',
      noPast: 'खत्म हुए टेस्ट अभी रखे नहीं जाते: उनके आँकड़े हर कार्ट के नीचे रहते हैं।',
      vs: (a: string, b: string) => `${a} बनाम ${b}`,
    },
    revenue: {
      title: 'जुड़ी कमाई',
      filters: 'फ़िल्टर',
      addons: 'ऐड-ऑन',
      upsells: 'अपसेल',
      help: 'कार्ट और उसके ऑफ़र से जोड़े गए आइटम, उन ऑर्डर में जो कैंसल नहीं हुए।',
    },
    opens: 'कार्ट खुले',
    checkouts: 'कार्ट से जुड़े आइटम वाले ऑर्डर',
    conversion: 'कन्वर्ज़न रेट',
    conversionHelp: 'हर बार कार्ट खुलने पर कार्ट से जुड़े आइटम वाले ऑर्डर।',
    vsBefore: (pct: string) => `पहले से ${pct}`,
    top: {
      title: 'सबसे अच्छे प्रोडक्ट',
      empty: 'अभी कार्ट से कोई प्रोडक्ट नहीं बिका',
      orders: (n: number) => (n === 1 ? '1 ऑर्डर' : `${n} ऑर्डर`),
    },
    versions: 'लाइव कार्ट के सामने टेस्ट कार्ट',
    emptyChart: 'इस समय के लिए अभी कुछ नहीं',
  }),
]
