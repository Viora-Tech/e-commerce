import { customerPageContent } from '@/data/customer-page'
import { translation } from '@/lib/i18n'

export default [
  translation(customerPageContent, {
    group: {
      label: 'समूह',
      new: 'नया',
      returning: 'दोबारा आने वाला',
      loyal: 'वफ़ादार',
      atRisk: 'खोने का ख़तरा',
      notes: {
        new: 'एक ऑर्डर या अभी कोई नहीं',
        returning: 'दूसरे ऑर्डर के लिए लौटे',
        loyal: (orders: number) => `${orders} ऑर्डर और अब भी ख़रीद रहे हैं`,
        atRisk: (days: number) => `${days} दिन से कोई ऑर्डर नहीं`,
      },
    },
    lastOrder: {
      heading: 'आख़िरी ऑर्डर',
      viewAll: (n: number) => `सभी ऑर्डर देखें (${n})`,
      createOrder: 'ऑर्डर बनाएँ',
      emptyHeading: 'अभी कोई ऑर्डर नहीं',
      emptyBody: 'उनका पहला ऑर्डर यहाँ दिखेगा। आप उनके लिए एक ऑर्डर बना भी सकते हैं।',
      total: 'कुल',
      quantity: (n: number) => `× ${n}`,
      untitled: 'बिना नाम का आइटम',
      linesFailed: 'इस ऑर्डर के आइटम लोड नहीं हो पाए',
      moreLines: 'बाक़ी आइटम ऑर्डर पेज पर हैं',
    },
    timeline: {
      heading: 'टाइमलाइन',
      placeholder: 'अपनी टीम के लिए टिप्पणी लिखें',
      post: 'पोस्ट करें',
      posted: 'टिप्पणी पोस्ट हो गई',
      failed: 'टिप्पणी पोस्ट नहीं हो पाई',
      hint: 'टिप्पणियाँ सिर्फ़ आपकी टीम देखती है।',
      empty: 'अभी कुछ नहीं। ऑर्डर, मैसेज और टिप्पणियाँ यहाँ दिखेंगी।',
      skipped: (what: string) => `${what} नहीं भेजा गया: पता बाउंस हुआ या शिकायत आई`,
      queued: (what: string) => `${what} भेजने की कतार में`,
      more: (n: number) => `${n} पुराने दिखाएँ`,
      less: 'कम दिखाएँ',
    },
    customer: {
      heading: 'ग्राहक',
      contact: 'संपर्क जानकारी',
      address: 'डिफ़ॉल्ट पता',
      marketing: 'मार्केटिंग',
      moreAddresses: (n: number) => `${n} और पते`,
      manage: 'पते मैनेज करें',
      showLess: 'कम दिखाएँ',
    },
    storeCredit: {
      showHistory: 'इतिहास दिखाएँ',
      hideHistory: 'इतिहास छिपाएँ',
    },
    giftCards: {
      issue: 'जारी करें',
      balance: 'बैलेंस',
      count: (n: number) => `${n} गिफ़्ट कार्ड`,
      empty: 'इस ग्राहक को कोई गिफ़्ट कार्ड जारी नहीं हुआ',
    },
  }),
]
