import { dynamicSourcePickerContent } from '@/data/dynamic-sources'
import { translation } from '@/lib/i18n'

export default [
  translation(dynamicSourcePickerContent, {
    title: 'डायनामिक सोर्स जोड़ें',
    intro: {
      text: 'टाइप करने की जगह अपने स्टोर का टेक्स्ट दिखाएँ।',
      richtext: 'टाइप करने की जगह अपने स्टोर का टेक्स्ट दिखाएँ।',
      image: 'अपलोड करने की जगह अपने स्टोर की इमेज दिखाएँ।',
      link: 'अपने स्टोर के किसी पेज से लिंक करें।',
      url: 'अपने स्टोर के किसी पेज से लिंक करें।',
      number: 'अपने स्टोर का कोई नंबर इस्तेमाल करें।',
      color: 'अपने स्टोर में सेव किया रंग इस्तेमाल करें।',
    },
    sections: {
      product: 'प्रोडक्ट',
      productMetafields: 'प्रोडक्ट मेटाफ़ील्ड',
      collection: 'कलेक्शन',
      collectionMetafields: 'कलेक्शन मेटाफ़ील्ड',
      shop: 'स्टोर',
    },
    entriesHint: 'अपने कंटेंट टाइप की एंट्री ढूँढने के लिए खोजें।',
    search: 'सोर्स खोजें',
    loading: 'सोर्स लोड हो रहे हैं',
    failed: 'सोर्स लोड नहीं हो पाए',
    empty: 'आपके स्टोर में अभी इस सेटिंग के लायक कुछ नहीं है।',
    emptyHelp: 'Settings › Custom data में एक्स्ट्रा फ़ील्ड जोड़ें, या Content › Content types में एंट्री।',
    noMatch: (query: string) => `“${query}” से कोई सोर्स नहीं मिला`,
  }),
]
