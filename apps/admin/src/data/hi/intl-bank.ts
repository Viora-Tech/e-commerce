import { intlBankContent } from '@/data/intl-bank'
import { translation } from '@/lib/i18n'

export default [
  translation(intlBankContent, {
    heading: 'विदेश से बैंक ट्रांसफ़र',
    help: 'दूसरी करेंसी (USD, GBP, EUR…) वाले मार्केट के ग्राहक उसी करेंसी में आपके खाते में पैसे भेजते हैं, जैसे Razorpay ग्लोबल अकाउंट। ऑर्डर "पेमेंट बाकी" पर रहता है, जब तक आप उसे पेड मार्क नहीं करते।',
    on: 'विदेश के ग्राहकों को दिखाएँ',
    active: 'चालू',
    off: 'बंद',
    empty: 'अभी कोई खाता नहीं है। जिस भी करेंसी में पैसे लेते हैं, उसका खाता जोड़ें।',
    add: 'खाता जोड़ें',
    edit: 'बदलें',
    remove: 'हटाएँ',
    removeLabel: (currency: string) => `${currency} खाता हटाएँ`,
    editLabel: (currency: string) => `${currency} खाता बदलें`,
    accountLine: (bank: string, last: string) => `${bank} · आखिरी अंक ${last}`,
    saved: 'सेव हो गया।',
    saveFailed: 'सेव नहीं हो पाया। फिर से कोशिश करें।',
    dialog: {
      addTitle: 'विदेश का बैंक खाता जोड़ें',
      editTitle: (currency: string) => `${currency} खाता`,
      description:
        'इस करेंसी में पेमेंट करने वाले ग्राहक ये जानकारी चेकआउट, धन्यवाद पेज और ऑर्डर ईमेल में देखते हैं। इन्हें अपने बैंक या Razorpay डैशबोर्ड से बिल्कुल वैसे ही कॉपी करें।',
      currency: 'करेंसी',
      currencyHelp: 'इस करेंसी वाले मार्केट के ग्राहकों को यह खाता दिखता है।',
      bankName: 'बैंक',
      accountHolder: 'खाताधारक',
      accountNumber: 'खाता नंबर या IBAN',
      routingCode: 'रूटिंग कोड',
      routingCodeHelp:
        'ABA रूटिंग नंबर (US), सॉर्ट कोड (UK), BSB (ऑस्ट्रेलिया) या ट्रांज़िट नंबर (कनाडा)। IBAN हो तो खाली छोड़ें।',
      swift: 'SWIFT / BIC',
      instructions: 'ग्राहक के लिए निर्देश',
      instructionsPlaceholder: 'रेफ़रेंस में अपना ऑर्डर नंबर लिखें। ट्रांसफ़र में 1 से 3 कामकाजी दिन लगते हैं।',
      taken: 'इस करेंसी में आपका एक खाता पहले से है।',
      cancel: 'रद्द करें',
      save: 'सेव करें',
    },
  }),
]
