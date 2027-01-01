import { themeEditorAppsContent } from '@/data/theme-editor-apps'
import { translation } from '@/lib/i18n'

export default [
  translation(themeEditorAppsContent, {
    missingBlock: (name: string) => `ऐप ब्लॉक: ${name} (उपलब्ध नहीं)`,
    importedEmbeds: 'आपकी Shopify थीम से',
    importedEmbedsNote:
      'वे ऐप एम्बेड जो थीम में Shopify पर थे। ये थीम में बने रहते हैं; जिनका ऐप हमारे पास है, उन्हें वही ऐप दिखाता है।',
    embedOurs: (app: string) => `${app} दिखाता है`,
    embedMissing: 'उपलब्ध नहीं',
    embedOff: 'थीम में बंद',
    scripts: 'असली स्टोर पेज',
    scriptsStop: 'एडिटिंग पर वापस',
    scriptsOn:
      'कैनवस आपका असली स्टोर पेज है, थीम की अपनी स्क्रिप्ट के साथ, ताकि प्री-ऑर्डर, कीमतें, स्लाइडर और मेन्यू ठीक वैसे दिखें जैसे खरीदारों को।',
    scriptsOff: 'एडिटिंग कैनवस पर वापस जाएँ।',
    scriptsNote:
      'पेज स्क्रिप्ट के साथ दिख रहा है। किसी सेक्शन को एडिट करने के लिए उस पर क्लिक करें। बिना सेव की थीम सेटिंग्स सेव के बाद दिखेंगी।',
    scriptsFrame: 'थीम स्क्रिप्ट के साथ स्टोर पेज',
    inspector: 'इंस्पेक्टर',
    inspectorOn: 'इंस्पेक्टर चालू: चुनने के लिए पेज पर किसी सेक्शन पर क्लिक करें। लिंक खोलने के लिए दबाएँ।',
    inspectorOff: 'इंस्पेक्टर बंद: लिंक स्टोर की तरह काम करते हैं। सेक्शन फिर से चुनने के लिए दबाएँ।',
    inspectorHint: 'इंस्पेक्टर बंद · लिंक स्टोर की तरह काम करते हैं। चुनने के लिए तीर फिर से चालू करें।',
  }),
]
