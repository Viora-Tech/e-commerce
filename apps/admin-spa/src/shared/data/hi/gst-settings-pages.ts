import { gstSettingsPagesContent } from '@/data/gst-settings-pages'
import { translation } from '@/lib/i18n'

export default [
  translation(gstSettingsPagesContent, {
    home: {
      title: 'सेटिंग्स',
      intro: 'आपकी GST जानकारी, PDF कैसा दिखे, कौन से दस्तावेज़ भेजें और उनके नंबर कैसे बनें।',
      edit: 'बदलें',
    },
    back: 'सेटिंग्स',
    moreOptions: 'और विकल्प',
    fewerOptions: 'कम विकल्प',
    sections: {
      business: {
        title: 'बिज़नेस की जानकारी',
        body: 'कानूनी नाम, GSTIN, पता, लोगो और हस्ताक्षर।',
      },
      design: {
        title: 'इनवॉइस डिज़ाइन',
        body: 'टेम्पलेट, फ़ॉन्ट, रंग और काग़ज़। टाइप करते ही प्रीव्यू बदलता है।',
      },
      documents: {
        title: 'दस्तावेज़',
        body: 'कौन से दस्तावेज़ चालू हैं, उन पर क्या दिखे, और उन पर छपने वाली शर्तें और नोट्स। टाइप करते ही प्रीव्यू बदलता है।',
      },
      numbering: {
        title: 'नंबरिंग',
        body: 'नंबर सीरीज़, अगला नंबर और HSN कोड।',
      },
      issuing: {
        title: 'जारी करना और एक्सपोर्ट',
        body: 'इनवॉइस कब जारी हों, ग्राहक उन्हें कहाँ पाएँ, GST रिटर्न और एक्सपोर्ट।',
      },
    },
    summary: {
      noLegalName: 'कानूनी नाम नहीं जोड़ा',
      noGstin: 'GSTIN नहीं',
      media: {
        both: 'लोगो और हस्ताक्षर जोड़े गए',
        logo: 'लोगो जोड़ा गया',
        signature: 'हस्ताक्षर जोड़ा गया',
        none: 'लोगो या हस्ताक्षर नहीं',
      },
      paper: (paper: string) => `${paper} काग़ज़`,
      documentsOn: (on: number, all: number) => `${all} में से ${on} दस्तावेज़ चालू`,
      attached: (n: number) => `${n} ईमेल के साथ जुड़ते हैं`,
      textAdded: 'शर्तें और नोट्स जोड़े गए',
      noText: 'कोई शर्तें या नोट्स नहीं',
      series: (n: number) => `${n} सीरीज़`,
      hsn: (digits: number) => `HSN ${digits} अंक`,
      defaultHsn: (code: string) => `डिफ़ॉल्ट HSN ${code}`,
      autoIssue: 'तुरंत जारी होते हैं',
      reviewFirst: 'जारी करने से पहले जाँचे जाते हैं',
      exportsLut: 'एक्सपोर्ट LUT के तहत',
      exportsIgst: 'एक्सपोर्ट IGST के साथ',
    },
  }),
]
