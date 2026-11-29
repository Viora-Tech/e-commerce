import { cartUpsellHelpContent } from '@/data/cart-upsell-help'
import { translation } from '@/lib/i18n'

export default [
  translation(cartUpsellHelpContent, {
    title: 'मदद',
    intro: 'कार्ट ड्रॉअर में मदद पाने के तरीके।',
    support: {
      title: 'हमसे बात करें',
      body: 'अटक गए या पक्का नहीं? WhatsApp पर मैसेज करें, हम आपका कार्ट सेट करने में मदद करेंगे।',
      action: 'WhatsApp पर चैट करें',
      greeting: 'नमस्ते, मुझे Cart drawer ऐप में मदद चाहिए।',
    },
    guide: {
      title: 'गाइड पढ़ें',
      body: 'कार्ट, इनाम, अपसेल, डिस्काउंट, स्टिकी कार्ट और A/B टेस्ट कैसे काम करते हैं, कदम दर कदम।',
      action: 'गाइड खोलें',
    },
    videos: {
      title: 'छोटे वीडियो',
      soon: 'जल्द आ रहे हैं',
      intro: 'छोटे वीडियो जल्द आ रहे हैं। तब तक गाइड में इनमें से हर एक है।',
      items: [
        { title: 'कार्ट एडिटर का टूर', line: 'हर मॉड्यूल और सेटिंग, एक बार में।' },
        { title: 'असली डिस्काउंट वाला इनाम बार', line: 'लक्ष्य पर फ़्री शिपिंग, छूट और गिफ़्ट।' },
        { title: 'अपसेल और सुझाव', line: 'प्रोडक्ट चुनें या कार्ट को चुनने दें।' },
        { title: 'दो कार्ट का A/B टेस्ट', line: 'विज़िटर बाँटें और देखें कौन सा कार्ट ज़्यादा कमाता है।' },
      ],
    },
  }),
]
