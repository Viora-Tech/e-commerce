import { orderRequestsContent } from '@/data/order-requests'
import { translation } from '@/lib/i18n'

export default [
  translation(orderRequestsContent, {
    problem: 'दिक्कत',
    oldItem: 'पुराना सामान',
    newItem: 'नया सामान',
    notBack: 'अभी वापस नहीं आया',
    back: (day) => `${day} को वापस आया`,
    condition: { good: 'अच्छा', used: 'इस्तेमाल किया हुआ', damaged: 'ख़राब' },
    order: (n) => `ऑर्डर #${n}`,
    notSent: 'अभी नहीं भेजा',
    expected: (day) => `${day} तक पहुंचेगा`,
    results: {
      exchange: 'बदला गया',
      repair: 'ठीक किया गया',
      refund: 'पैसे वापस',
      store_credit: 'स्टोर क्रेडिट',
      send_back: 'वापस भेजा',
      reship: 'फिर से भेजा',
    },
    exchanged: 'एक्सचेंज हुआ',
    notes: {
      part: (n, of) => `${of} में से ${n}: `,
      replacedOn: (day) => `${day} को बदला गया`,
      exchangedOn: (day) => `${day} को एक्सचेंज हुआ`,
      open: {
        return: 'रिटर्न चल रहा है',
        exchange: 'एक्सचेंज चल रहा है',
        warranty: 'वारंटी क्लेम चल रहा है',
        rto: 'आपके पास वापस आया',
      },
      freeFor: 'इसके बदले मुफ़्त:',
    },
    challan: {
      title: 'डिलीवरी चालान अभी नहीं बना',
      body: 'यह सामान बिना GST इनवॉइस के मुफ़्त जा रहा है। इसके साथ डिलीवरी चालान जाता है।',
      action: 'डिलीवरी चालान बनाएं',
    },
  }),
]
