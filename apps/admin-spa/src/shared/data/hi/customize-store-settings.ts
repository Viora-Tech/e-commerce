import { PREFERENCE_LIMITS } from '@commerce/core/preferences'
import { customizeStoreSettingsContent } from '@/data/customize-store-settings'
import { translation } from '@/lib/i18n'

export default [
  translation(customizeStoreSettingsContent, {
    title: 'स्टोर सेटिंग्स',
    intro: 'ये हर थीम पर लागू होती हैं।',
    name: { title: 'स्टोर का नाम', label: 'स्टोर का नाम', required: 'स्टोर का नाम डालें' },
    password: {
      title: 'पासवर्ड पेज',
      lock: 'स्टोर को पासवर्ड से लॉक करें',
      lockHelp: 'सिर्फ़ पासवर्ड वाले लोग ख़रीदारी कर पाएँगे',
      password: 'पासवर्ड',
      passwordHelp: `कम से कम ${PREFERENCE_LIMITS.passwordMin} अक्षर`,
      message: 'पेज पर दिखने वाला मैसेज',
      messageHint: 'जल्द खुल रहा है। अपना ईमेल छोड़ें।',
    },
    search: { title: 'सर्च इंजन', seoTitle: 'टाइटल', seoDescription: 'डिस्क्रिप्शन' },
    save: 'सेव करें',
    discard: 'बदलाव छोड़ें',
    saved: 'स्टोर सेटिंग्स सेव हो गईं',
    failed: 'स्टोर सेटिंग्स सेव नहीं हुईं। फिर से कोशिश करें।',
    loadFailed: 'यह सेटिंग लोड नहीं हुई।',
    retry: 'फिर से कोशिश करें',
  }),
]
