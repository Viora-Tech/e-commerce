import type { cartContent } from '../cart'

type Refused = typeof cartContent.refused
/** `cartContent.refused` in any language. */
export type CartRefusedWords = {
  [K in keyof Refused]: Refused[K] extends string ? string : Refused[K]
}

/** Hindi overlay for cart words (`data/cart.ts`) the storefront shows in Hindi: keys left out read in English. */
export const cartContentHi: { priceChanged?: string; refused: CartRefusedWords } = {
  priceChanged: 'आपके जोड़ने के बाद इस सामान की कीमत बदल गई है।',
  refused: {
    soldOut: 'यह सामान अभी-अभी बिक गया, इसलिए आपके कार्ट में नहीं जुड़ा।',
    preorderFull: 'इस सामान के प्री-ऑर्डर पूरे हो गए हैं, इसलिए यह आपके कार्ट में नहीं जुड़ा।',
    cartLimit: (title, max) =>
      `एक ऑर्डर में ${title || 'इस सामान'} के ${max} तक ही खरीदे जा सकते हैं, और आपके कार्ट में उतने हैं।`,
    atMost: 'आपके कार्ट में यह सामान पहले से उतना है जितना आप ऑर्डर कर सकते हैं।',
    notOnSale: 'यह सामान अभी बिक्री पर नहीं है।',
    hidden: 'यह सामान अब यहाँ नहीं बिकता।',
    notSoldInMarket: 'यह सामान आपके देश में नहीं बिकता।',
    failed: 'यह सामान आपके कार्ट में नहीं जुड़ सका। कृपया फिर कोशिश करें।',
  },
}
