/** Year recap page words in Hindi (overlay of `data/recap.ts`, same shape). */
import type { HourBucket } from '@commerce/core/recap'
import type { RecapContent } from '../recap'

const MONTHS = [
  'जनवरी',
  'फ़रवरी',
  'मार्च',
  'अप्रैल',
  'मई',
  'जून',
  'जुलाई',
  'अगस्त',
  'सितंबर',
  'अक्टूबर',
  'नवंबर',
  'दिसंबर',
]

const TYPES: Record<HourBucket, string> = {
  early: 'सुबह वाले शॉपर',
  lunch: 'दिन वाले शॉपर',
  evening: 'शाम के खिलाड़ी',
  night: 'रात के उल्लू',
}

const RANGES: Record<HourBucket, string> = {
  early: 'सुबह 5 से 9 बजे के बीच',
  lunch: 'सुबह 9 से शाम 5 बजे के बीच',
  evening: 'शाम 5 से 10 बजे के बीच',
  night: 'रात 10 से सुबह 5 बजे के बीच',
}

const TAGS: Record<HourBucket, string> = {
  early: 'पहली चाय, पहली कार्ट.',
  lunch: 'लंच ब्रेक में शॉपिंग.',
  evening: 'काम के बाद, मैच से पहले.',
  night: 'गेमिंग का सबसे अच्छा समय, शॉपिंग का भी.',
}

export const recapContentHi: RecapContent = {
  pageTitle: (store, year) => `${store} के साथ आपका ${year}`,
  chrome: {
    share: 'शेयर',
    close: 'बंद करें',
    next: 'आगे',
    back: 'पीछे',
    nextSlide: 'अगली स्लाइड',
    backSlide: 'पिछली स्लाइड',
    pause: 'रोकें',
    play: 'चलाएँ',
    sound: 'आवाज़',
    keysHint: '← → आगे-पीछे · Space रोकें · M आवाज़',
    progress: (i, n) => `स्लाइड ${i} / ${n}`,
  },
  chapters: {
    intro: 'आपका साल',
    orders: 'आपके ऑर्डर',
    product: 'आपकी पसंद',
    brand: 'आपका ब्रांड',
    saved: 'आपकी बचत',
    hour: 'शॉपर टाइप',
    since: 'कब से साथ',
    rank: 'आपकी रैंक',
    pick: 'आपकी पसंद',
    club: 'अच्छी संगत',
    thanks: 'शुक्रिया',
  },
  intro: {
    title: (year) => `आपका ${year}`,
    at: (store) => `${store} पर`,
    titleWide: (year, store) => `${store} पर आपका ${year}.`,
    body: (name, days) =>
      `${name ? `${name}, ` : ''}हर निशान आपके साल का एक दिन है. लंबे बैंगनी निशान वे ${days} दिन हैं जब आपने ऑर्डर किया.`,
    start: 'शुरू करें',
    orders: () => 'ऑर्डर',
    ringLabel: (days, year) => `${year} के दिनों का घेरा, ${days} ऑर्डर वाले दिन बैंगनी`,
  },
  orders: {
    heading: (n) => `आपने ${n} बार ऑर्डर किया.`,
    body: (items, month) =>
      `${items} गियर.${month === null ? '' : ` ${MONTHS[month] ?? ''} आपका सबसे व्यस्त महीना था.`}`,
    busiest: 'सबसे ज़्यादा',
    monthShort: (m) => MONTHS[m] ?? '',
    monthLetter: (m) => (MONTHS[m] ?? '').charAt(0),
    barsLabel: (m) => `हर महीने के ऑर्डर; ${MONTHS[m] ?? ''} सबसे व्यस्त`,
    ordersLabel: () => 'ऑर्डर',
    itemsLabel: () => 'आइटम',
    busiestLabel: 'सबसे व्यस्त महीना',
  },
  product: {
    eyebrow: 'आपका सबसे पसंदीदा गियर',
    body: (units) => (units > 1 ? `आप इसके लिए लौटे: इस साल ${units}.` : 'इस साल आपकी टॉप पसंद.'),
  },
  brand: {
    heading: (brand) => `आप ${brand} वाले थे.`,
    body: (units, items, others) =>
      `आपके ${items} में से ${units} आइटम एक ब्रांड के थे.${others.length ? ` बाकी ${others.join(' और ')} के.` : ''}`,
    count: (n) => `${n} आइटम`,
    note: 'हर ब्लॉक आपका खरीदा एक आइटम है.',
  },
  saved: {
    heading: (amount) => `आपने ${amount} बचाए.`,
    body: 'इस साल आपके ऑर्डर पर डिस्काउंट कोड से.',
    codes: 'डिस्काउंट कोड',
    note: 'बचत = इस साल आपके ऑर्डर पर मिली छूट.',
  },
  hour: {
    types: TYPES,
    heading: (type) => `आप हैं ${type}.`,
    earned: 'यह कैसे मिला',
    earnedLine: (n, total, bucket) =>
      `आपके ${total} में से ${n} ऑर्डर ${RANGES[bucket]} आए. ${TAGS[bucket]}`,
    mostOrders: 'सबसे ज़्यादा ऑर्डर',
    hourNumber: (h) => String(h % 12 === 0 ? 12 : h % 12),
    amPm: (h) => (h < 12 ? 'AM' : 'PM'),
    ringLabel: (time) => `दिन के हर घंटे के ऑर्डर; सबसे ज़्यादा ${time} पर`,
  },
  since: {
    heading: (month) => `${month} से हमारे साथ.`,
    headingNew: (year) => `${year} में नए. स्वागत है.`,
    body: (months) => `${months} महीने. हर बिंदु एक महीना है; बैंगनी वाले महीनों में आपने ऑर्डर किया.`,
    bodyNew: 'हर बिंदु एक महीना है; बैंगनी वाले महीनों में आपने ऑर्डर किया.',
    month: (m, year) => `${MONTHS[m] ?? ''} ${year}`,
    points: (n) => `${n.toLocaleString('en-IN')} पॉइंट`,
    pointsNote: 'आपके अकाउंट में',
    dotsLabel: (n) => `पिछले दो साल में ${n} महीनों में ऑर्डर`,
  },
  rank: {
    top: (p) => `टॉप ${p}%`,
    of: (store) => `इस साल ${store} के शॉपर्स में`,
    body: 'हर बार शॉपर्स का एक हिस्सा है, ऑर्डर के हिसाब से. लंबा वाला आप हैं.',
    you: 'आप',
    note: 'ऑर्डर और आइटम से रैंक, पैसे से कभी नहीं.',
  },
  pick: {
    eyebrow: (year) => `आपकी ${year} की पसंद`,
    body: (day) => `${day} को ऑर्डर किया. एक बढ़िया खरीद काफ़ी है.`,
  },
  club: {
    heading: 'आप अकेले नहीं थे.',
    brand: (n, brand) =>
      `इस साल ${n.toLocaleString('en-IN')} शॉपर्स ने ${brand} चुना. आप उन बिंदुओं में से एक हैं.`,
    city: (n, city) => `इस साल ${n.toLocaleString('en-IN')} ऑर्डर ${city} गए. आपका भी उनमें है.`,
    store: (n, store) =>
      `इस साल ${n.toLocaleString('en-IN')} नए शॉपर्स ${store} से जुड़े. आप उनमें से एक हैं.`,
    you: 'आप',
    dotsLabel: 'शॉपर्स का ग्रिड, आप बैंगनी में',
    delivered: (days) => `${days} दिन में पहुँचा`,
    ordered: (day) => `${day} को ऑर्डर किया`,
  },
  thanks: {
    heading: 'बढ़िया साल के लिए शुक्रिया.',
    headingOne: (name) => (name ? `हमें आज़माने का शुक्रिया, ${name}.` : 'हमें आज़माने का शुक्रिया.'),
    gift: (offer, until) => `आपके अगले ऑर्डर पर ${offer}, ${until} तक.`,
    giftLabel: (year) => `आपका ${year} का तोहफ़ा`,
    percent: (p) => `${p}% छूट`,
    amount: (a) => `${a} छूट`,
    over: (min) => `${min} से ऊपर के ऑर्डर पर`,
    codeSoon: 'आपका कोड रीकैप मैसेज के साथ आएगा.',
    copy: 'कॉपी',
    copied: 'कॉपी हुआ',
    shop: 'अभी खरीदें',
    share: 'मेरा साल शेयर करें',
    seeYou: (next) => `${next} में मिलेंगे.`,
  },
  share: {
    title: 'अपना साल शेयर करें',
    pick: 'कार्ड पर क्या दिखे, चुनें',
    picked: (n, max) => `${max} में ${n}`,
    story: 'स्टोरी',
    square: 'स्क्वेयर',
    firstName: 'मेरा पहला नाम दिखाएँ',
    instagram: 'Instagram',
    whatsapp: 'WhatsApp',
    download: 'डाउनलोड',
    copyLink: (host) => `लिंक कॉपी करें · ${host}`,
    copied: 'लिंक कॉपी हुआ',
    close: 'बंद करें',
    making: 'आपका कार्ड बन रहा है…',
    failed: 'कार्ड नहीं बन पाया. फिर से कोशिश करें.',
    fileName: (year) => `my-${year}-recap.png`,
    shareText: (store) => `${store} के साथ मेरा साल.`,
  },
  card: {
    title: (name, year) => (name ? `${name}’s ${year}` : `My ${year}`),
    orders: (n) => (n === 1 ? 'order' : 'orders'),
    top: (p) => `Top ${p}%`,
    labels: {
      rank: 'shoppers',
      brand: 'top brand',
      hour: 'peak hour',
      orders: 'orders',
      items: 'items',
      month: 'busiest month',
    },
  },
  ended: {
    title: 'यह रीकैप खत्म हो गया',
    body: 'लिंक अपनी आखिरी तारीख पर बंद हो गया. आप अब भी स्टोर पर जा सकते हैं.',
    shop: 'स्टोर पर जाएँ',
  },
  start: {
    pageTitle: 'आपका साल का रीकैप',
    noneTitle: 'अभी आपके लिए कोई रीकैप नहीं',
    noneBody: (year: number) =>
      `आपका रीकैप ${year} में किए गए ऑर्डर दिखाता है. इस अकाउंट पर हमें कोई ऑर्डर नहीं मिला. अगर आपने किसी दूसरे ईमेल या फ़ोन नंबर से ऑर्डर किया था, तो उससे साइन इन करें.`,
    shop: 'स्टोर पर जाएँ',
    otherAccount: 'दूसरा अकाउंट इस्तेमाल करें',
  },
}
