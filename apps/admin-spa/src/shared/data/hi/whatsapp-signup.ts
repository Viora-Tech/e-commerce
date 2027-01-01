import { siteConfig } from '@commerce/config/site'
import { whatsappSignupContent } from '@/data/whatsapp-signup'
import { translation } from '@/lib/i18n'

export default [
  translation(whatsappSignupContent, {
    title: 'एक कदम में जोड़ें',
    intro:
      'Facebook से साइन इन करें और अपना WhatsApp Business अकाउंट और नंबर चुनें या बनाएं। नीचे की जानकारी हम आपके लिए भर देंगे।',
    connect: 'Facebook से जोड़ें',
    connectApp: 'मैं WhatsApp Business ऐप इस्तेमाल करता हूं',
    appHelp: `क्या आप पहले से WhatsApp Business ऐप में ग्राहकों से बात करते हैं? "मैं WhatsApp Business ऐप इस्तेमाल करता हूं" चुनें, ताकि ऐप और आपकी चैट फ़ोन पर बनी रहें और ${siteConfig.brand.name} उसी नंबर से ऑर्डर मैसेज भेजे।`,
    connecting: 'Facebook में पूरा हो रहा है…',
    saving: 'आपका नंबर जोड़ रहे हैं…',
    connected: 'WhatsApp जुड़ गया',
    cancelled: 'WhatsApp साइन-अप पूरा होने से पहले बंद हो गया।',
    failed: 'WhatsApp जुड़ नहीं पाया। फिर कोशिश करें।',
    blocked: 'Facebook नहीं खुला। इस पेज के लिए पॉप-अप चालू करें और फिर कोशिश करें।',
    manual: 'या नीचे जानकारी खुद भरें।',
    account: 'जुड़ा हुआ अकाउंट',
    number: 'नंबर',
    name: 'दिखने वाला नाम',
    quality: 'क्वालिटी',
    connectedOn: 'जुड़ा',
    disconnect: 'हटाएं',
    disconnectTitle: 'WhatsApp हटाएं?',
    disconnectBody: 'जब तक आप इसे फिर से नहीं जोड़ते, ग्राहकों को आपकी दुकान से WhatsApp मैसेज नहीं मिलेंगे।',
    disconnected: 'WhatsApp हटा दिया',
    status: {
      active: 'चल रहा है',
      restricted: 'Meta ने सीमित किया',
      disabled: 'Meta ने बंद किया',
      disconnected: 'Meta में हटाया गया',
    },
    statusHelp:
      'Meta ने इस अकाउंट में बदलाव किया। वजह देखने के लिए WhatsApp Manager खोलें, फिर ज़रूरत हो तो दोबारा जोड़ें।',
    notRegistered:
      'Meta ने अभी यह नंबर भेजने के लिए रजिस्टर नहीं किया। WhatsApp Manager में नंबर खोलकर रजिस्ट्रेशन पूरा करें, फिर दोबारा जोड़ें।',
    lastFailure: 'आखिरी फ़ेल मैसेज',
    lastTemplate: 'आखिरी टेम्पलेट अपडेट',
    appContacts: 'ऐप से कॉन्टैक्ट',
    appHistory: 'ऐप से चैट',
    appSyncError: 'Meta ने मना क्यों किया',
    appSync: {
      pending: 'Meta से मांगना बाकी है',
      requested: 'Meta से मांगा, इंतज़ार है',
      received: 'मिल गए',
      importing: 'Inbox में आ रहे हैं',
      done: 'Inbox में हैं',
      declined: 'शेयर नहीं किया (ऐप में बंद किया)',
      failed: 'Meta ने मना किया, फिर कोशिश कर रहे हैं',
      gave_up: 'Meta ने मना किया। फिर से कोशिश के लिए दोबारा जोड़ें',
    },
    billing:
      'Meta WhatsApp मैसेज का बिल आपके WhatsApp Business अकाउंट पर भेजता है। WhatsApp Manager में (रुपयों में) पेमेंट का तरीका जोड़ें ताकि मैसेज जाते रहें।',
  }),
]
