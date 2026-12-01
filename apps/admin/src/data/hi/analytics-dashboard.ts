import { analyticsDashboardContent } from '@/data/analytics-dashboard'
import { translation } from '@/lib/i18n'

export default translation(analyticsDashboardContent, {
  title: 'एनालिटिक्स',
  refreshed: (time) => `आज ${time} पर ताज़ा किया`,
  newExploration: 'नई रिपोर्ट बनाएं',
  more: 'और विकल्प',
  export: 'एक्सपोर्ट',
  print: 'प्रिंट',
  customize: 'बदलें',
  done: 'हो गया',
  reset: 'पहले जैसा करें',
  hideCard: (title) => `${title} छिपाएं`,
  hidden: 'छिपे कार्ड',
  showCard: (title) => `${title} दिखाएं`,
  swapMetric: (title) => `${title} बदलें`,
  noData: 'इन तारीखों का कोई डेटा नहीं',
  loadFailed: 'इन तारीखों का एनालिटिक्स लोड नहीं हो सका',
  compare: {
    label: 'किससे तुलना',
    none: 'कोई तुलना नहीं',
    previous: 'पिछली अवधि',
    year: 'पिछला साल',
  },
  cards: {
    totalSales: {
      title: 'समय के साथ कुल बिक्री',
      help: 'कुल बिक्री में से छूट और रिटर्न घटाकर, शिपिंग जोड़कर। रद्द ऑर्डर नहीं गिने जाते।',
    },
    breakdown: {
      title: 'कुल बिक्री का हिसाब',
      help: 'इन तारीखों में ग्रॉस बिक्री से कुल बिक्री तक का हिसाब।',
    },
    channels: {
      title: 'सेल्स चैनल के हिसाब से बिक्री',
      help: 'ऑर्डर कहां से आया, उसके हिसाब से कुल बिक्री।',
    },
    aov: {
      title: 'समय के साथ औसत ऑर्डर वैल्यू',
      help: 'हर दिन की कुल बिक्री को ऑर्डर से भाग देकर।',
    },
    products: {
      title: 'प्रोडक्ट के हिसाब से बिक्री',
      help: 'इन तारीखों में हर प्रोडक्ट की बिक्री, सबसे ज़्यादा बिकने वाले पहले।',
    },
    sessions: {
      title: 'समय के साथ सेशन',
      help: 'असली ग्राहकों की विज़िट। 30 मिनट कुछ न करने पर विज़िट खत्म; बॉट और आपकी अपनी विज़िट नहीं गिनी जातीं।',
    },
    conversion: {
      title: 'समय के साथ कन्वर्ज़न रेट',
      help: 'स्टोरफ़्रंट से हुए ऑर्डर को सेशन से भाग देकर।',
    },
    funnel: {
      title: 'कन्वर्ज़न का हिसाब',
      help: 'कितने सेशन में कार्ट में डाला, चेकआउट तक पहुंचे और ऑर्डर पूरा किया।',
    },
    devices: {
      title: 'डिवाइस के हिसाब से सेशन',
      help: 'विज़िटर किस तरह के डिवाइस पर आए।',
    },
    locations: {
      title: 'जगह के हिसाब से सेशन',
      help: 'विज़िटर किस देश से आए।',
    },
    states: {
      title: 'राज्य के हिसाब से बिक्री',
      help: 'ऑर्डर जिस राज्य में जाता है, उसके हिसाब से कुल बिक्री।',
    },
    referrers: {
      title: 'रेफ़रर के हिसाब से सेशन',
      help: 'किस साइट से विज़िटर आए; सीधे आने वाले अलग दिखते हैं।',
    },
    pages: {
      title: 'लैंडिंग पेज के हिसाब से सेशन',
      help: 'विज़िटर ने सबसे ज़्यादा कौन से पेज खोले।',
    },
    payments: {
      title: 'पेमेंट तरीके के हिसाब से बिक्री',
      help: 'ग्राहकों ने कैसे पेमेंट किया, उसके हिसाब से कुल बिक्री।',
    },
  },
  funnel: {
    sessions: 'सेशन',
    carts: 'कार्ट में डाला',
    checkouts: 'चेकआउट तक पहुंचे',
    orders: 'चेकआउट पूरा किया',
  },
  channels: { online: 'ऑनलाइन स्टोर' },
  umamiOff: 'विज़िटर यहां देखने के लिए Umami जोड़ें।',
  umamiSetUp: 'सेट अप करें',
  reportsList: {
    title: 'रिपोर्ट',
    search: 'रिपोर्ट खोजें',
    sort: 'क्रम',
    sortBy: { name: 'नाम', category: 'श्रेणी', viewed: 'आखिरी बार देखा', creator: 'किसने बनाई' },
    ascending: 'पुराने पहले',
    descending: 'नए पहले',
    ascendingText: 'A से Z',
    descendingText: 'Z से A',
    columns: { name: 'नाम', category: 'श्रेणी', viewed: 'आखिरी बार देखा', creator: 'किसने बनाई' },
    custom: 'अपनी क्वेरी',
    answer: 'AI जवाब',
    team: 'आपकी टीम',
    noMatch: 'आपकी खोज से कोई रिपोर्ट नहीं मिली',
    rename: 'नाम बदलें',
    remove: 'हटाएं',
    actions: (name) => `${name} के विकल्प`,
  },
  breakdownLines: {
    gross: 'ग्रॉस बिक्री',
    discounts: 'छूट',
    returns: 'रिटर्न',
    net: 'नेट बिक्री',
    shipping: 'शिपिंग चार्ज',
    tax: 'टैक्स',
    total: 'कुल बिक्री',
  },
})
