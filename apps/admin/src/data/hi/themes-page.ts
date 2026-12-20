import { themeNameMenuContent, themeShareContent, themesPageContent } from '@/data/themes-page'
import { translation } from '@/lib/i18n'

export default [
  translation(themesPageContent, {
    title: 'थीम',
    addTheme: 'थीम जोड़ें',
    fromPreset: 'किसी प्रीसेट से शुरू करें',
    fromPresetHelp: 'हमारे प्रीसेट, ब्लॉक्स या खाली थीम',
    fromZip: 'zip फ़ाइल अपलोड करें',
    fromZipHelp: 'Shopify की, या आपकी डाउनलोड की हुई थीम',
    currentTheme: 'मौजूदा थीम',
    library: 'थीम लाइब्रेरी',
    draft: 'ड्राफ़्ट',
    saved: (when) => `${when} सेव हुई`,
    savedBy: (saved, who) => `${saved} · ${who}`,
    remove: 'हटाएँ',
    removed: 'थीम हटा दी गई',
    removeTitle: (name) => `${name} हटाएँ?`,
    removeConfirm: 'थीम हटाएँ',
    published: (name) => `${name} लाइव है`,
    viewStore: 'स्टोर देखें',
  }),
  translation(themeShareContent, {
    action: 'प्रीव्यू शेयर करें',
    title: (name) => `${name} का प्रीव्यू शेयर करें`,
    link: 'प्रीव्यू लिंक',
    copy: 'कॉपी करें',
    copied: 'लिंक कॉपी हो गया',
    copyFailed: 'लिंक कॉपी नहीं हो सका। उसे चुनकर ख़ुद कॉपी करें।',
    help: '14 दिन तक चलता है। जिसके पास लिंक है, उसे यह ड्राफ़्ट दिखता है, आपकी लाइव थीम नहीं।',
    open: 'प्रीव्यू खोलें',
    qr: 'QR कोड, जो फ़ोन पर प्रीव्यू खोलता है',
    failed: 'प्रीव्यू लिंक नहीं बन सका।',
    retry: 'फिर कोशिश करें',
  }),
  translation(themeNameMenuContent, {
    label: (name) => `${name}: थीम मेन्यू`,
    newTab: 'नए टैब में प्रीव्यू',
  }),
]
