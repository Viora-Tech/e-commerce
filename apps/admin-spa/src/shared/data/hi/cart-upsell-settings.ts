import { cartUpsellSettingsContent } from '@/data/cart-upsell-settings'
import { translation } from '@/lib/i18n'

export default [
  translation(cartUpsellSettingsContent, {
    title: 'सेटिंग्स',
    back: 'कार्ट ड्रॉअर',
    openEditor: 'एडिटर खोलें',
    saved: 'ड्रॉअर के रंग सेव हो गए',
    failed: 'ड्रॉअर के रंग सेव नहीं हो सके',
    loadFailed: 'ड्रॉअर के रंग लोड नहीं हो सके',
    colours: {
      title: 'ड्रॉअर के रंग',
      intro: 'आपके कार्ट ड्रॉअर के रंग: इसके बटन, इनाम बार और बचत, और बैकग्राउंड।',
      useTheme: 'थीम के रंग इस्तेमाल करें',
      onHelp: 'चालू: ड्रॉअर आपकी स्टोर थीम के रंग लेता है। थीम बदलें तो ड्रॉअर भी बदलेगा।',
      offHelp: 'बंद: नीचे ड्रॉअर के अपने रंग चुनें। हर रंग आपकी थीम से शुरू होता है।',
      fromTheme: 'आपकी थीम से',
      yours: 'आपके रंग',
      reset: 'थीम पर वापस लाएँ',
      changed: (hex: string) => `बदला गया · आपकी थीम में ${hex} है`,
      hexInvalid: '#1E3A8A जैसा रंग लिखें',
      pick: (name: string) => `${name} का रंग चुनें`,
      onNote: 'ड्रॉअर के अपने रंग चुनने के लिए इसे बंद करें।',
      offNote:
        'ड्रॉअर में टेक्स्ट और लाइनें अब भी आपकी थीम से आती हैं। थीम से फिर मिलाने के लिए “थीम के रंग इस्तेमाल करें” चालू करें।',
      names: {
        button: 'बटन',
        buttonText: 'बटन का टेक्स्ट',
        savings: 'प्रोग्रेस बार और बचत',
        background: 'ड्रॉअर का बैकग्राउंड',
      },
    },
    preview: {
      title: 'प्रीव्यू',
      theme: 'थीम के रंग',
      yours: 'आपके रंग',
      caption: 'आपके प्रोडक्ट से बना एक नमूना कार्ट। ड्रॉअर में क्या दिखे, यह एडिटर में बदलें।',
    },
  }),
]
