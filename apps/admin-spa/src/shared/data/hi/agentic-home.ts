import { siteConfig } from '@commerce/config/site'
import { agenticHomeContent } from '@/data/agentic-home'
import { translation } from '@/lib/i18n'

export default [
  translation(agenticHomeContent, {
    section: 'एजेंटिक सेल्स',
    more: 'और विकल्प',
    menu: {
      connect: 'एजेंट जोड़ें',
      controls: 'कंट्रोल',
      readiness: 'कैटलॉग की तैयारी',
      knowledge: 'नॉलेज बेस',
    },
    headline: {
      waiting: 'भारत में एजेंट चेकआउट अभी नहीं खुला, फिर भी AI असिस्टेंट आपके प्रोडक्ट दिखा सकते हैं',
      live: (names) => `आपके प्रोडक्ट ${names} पर लाइव हैं`,
    },
    getReady: 'एजेंटिक बिक्री की तैयारी करें',
    review: 'देखें',
    done: 'हो गया',
    todo: 'करना है',
    terms: 'एजेंट सिर्फ़ वही देखते हैं जो आप कंट्रोल में चुनते हैं। एजेंट से आए ऑर्डर बाकी ऑर्डर की तरह ऑर्डर में आते हैं।',
    channels: {
      heading: 'चैनल',
      settings: 'चैनल सेटिंग',
      settingsBody:
        'ChatGPT, Google AI Mode, Perplexity और Copilot के अंदर चेकआउट भारत में बाद में खुलेगा। आपको अप्लाई नहीं करना है: हर एक के खुलने पर आपका स्टोर यहाँ लिस्ट हो जाएगा।',
      controls: 'कंट्रोल खोलें',
      other: 'दूसरे चैनल',
      otherTip:
        'दूसरे AI असिस्टेंट llms.txt और एजेंट एंडपॉइंट से आपका स्टोर पढ़ते हैं और खरीदारों को आपके प्रोडक्ट दिखा सकते हैं।',
      sessionsNote: 'पिछले 30 दिन',
      productsVisible: 'दिखने वाले प्रोडक्ट',
      orders: 'ऑर्डर',
      none: '—',
    },
    sources: {
      heading: 'स्रोत',
      catalog: `${siteConfig.brand.name} कैटलॉग`,
      products: (n) => `${n} प्रोडक्ट`,
      knowledge: 'नॉलेज बेस',
      knowledgeCount: (published, total) => `${total} में से ${published} पब्लिश`,
      score: 'AI-रेडी स्कोर',
      scoreOf: (score) => `${score}/100`,
      ready: 'तैयार',
      needsWork: 'काम बाकी है',
      scoreBody: (issues) =>
        issues === 0
          ? 'एजेंट हर लाइव प्रोडक्ट को पढ़ और मिला सकते हैं।'
          : `${issues} कमियों से कुछ प्रोडक्ट एजेंट के लिए पढ़ना या मिलाना मुश्किल है।`,
      scoreAction: 'अपना प्रोडक्ट डेटा देखें',
      endpoint: 'एजेंट एंडपॉइंट',
      endpointValue: '/api/mcp',
    },
    period: {
      heading: 'पिछले 30 दिन',
      orders: 'ऑर्डर',
      sales: 'बिक्री',
    },
  }),
]
