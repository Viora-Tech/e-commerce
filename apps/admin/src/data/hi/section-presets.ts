import { sectionPresetsContent } from '@commerce/blocks/section-presets'
import { translation } from '@/lib/i18n'

export default [
  translation(sectionPresetsContent, {
    Hero: {
      slideshow: { label: 'स्लाइडशो', description: 'दो स्लाइड जो अपने आप बदलती हैं' },
      centred: { label: 'बीच में', description: 'एक बड़ी तस्वीर, शब्द बीच में' },
      split: { label: 'आधा-आधा', description: 'एक तरफ़ शब्द, दूसरी तरफ़ तस्वीर' },
      video: { label: 'वीडियो', description: 'आपके शब्दों के पीछे चलता वीडियो' },
    },
    FeatureCards: {
      three: { label: '3 एक साथ', description: 'आइकन वाले कार्ड, एक लाइन में तीन' },
      four: { label: '4 एक साथ', description: 'एक लाइन में चार छोटे कार्ड' },
      two: { label: '2 एक साथ', description: 'एक लाइन में दो चौड़े कार्ड' },
      text: { label: 'सिर्फ़ शब्द', description: 'आइकन नहीं, सिर्फ़ टाइटल और शब्द' },
    },
    ImageBanner: {
      centred: { label: 'बीच में', description: 'तस्वीर के बीच में शब्द' },
      left: { label: 'बाईं ओर', description: 'तस्वीर की बाईं ओर शब्द' },
      tall: { label: 'ऊँचा', description: 'ऊँची तस्वीर, शब्द बीच में' },
    },
    ImageWithText: {
      imageLeft: { label: 'तस्वीर बाईं ओर', description: 'पहले तस्वीर, शब्द दाईं ओर' },
      imageRight: { label: 'तस्वीर दाईं ओर', description: 'पहले शब्द, तस्वीर दाईं ओर' },
    },
    FeatureChecklist: {
      imageLeft: { label: 'तस्वीर बाईं ओर', description: 'लिस्ट की बाईं ओर तस्वीर' },
      imageRight: { label: 'तस्वीर दाईं ओर', description: 'लिस्ट की दाईं ओर तस्वीर' },
    },
    BlocksFooter: {
      storeAndLinks: {
        label: 'स्टोर और लिंक',
        description: 'लोगो, एक लाइन और सोशल, लिंक के 4 कॉलम, फिर © और पेमेंट',
      },
      storeAndLinksBig: {
        label: 'स्टोर और लिंक, बड़ा',
        description: 'वही, नीचे चौड़े लिंक सेक्शन और "सभी देखें" के साथ',
      },
      linksWithBadges: {
        label: 'बैज वाले लिंक',
        description: 'आइकन और "नया" या "सेल" बैज वाले लिंक, लिंक के 4 कॉलम',
      },
      newsletterFirst: {
        label: 'पहले न्यूज़लेटर',
        description: 'ऊपर बड़ा ईमेल साइनअप, फिर लिंक कॉलम और ©',
      },
      simple: { label: 'सादा', description: 'एक लाइन: लोगो, कुछ लिंक और सोशल, फिर ©' },
    },
  }),
]
