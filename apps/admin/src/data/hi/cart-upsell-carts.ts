import { cartUpsellCartsContent } from '@/data/cart-upsell-carts'
import { translation } from '@/lib/i18n'

export default [
  translation(cartUpsellCartsContent, {
    title: 'सभी कार्ट',
    back: 'कार्ट ड्रॉअर',
    loadFailed: 'आपके कार्ट लोड नहीं हो सके',
    failed: 'यह नहीं हुआ। फिर से कोशिश करें।',
    live: {
      title: 'लाइव कार्ट',
      createTest: 'टेस्ट बनाएँ',
      createTestOff: 'पहले एक कार्ट लाइव करें, फिर उसके सामने दूसरा कार्ट टेस्ट करें।',
      testRunning: 'एक टेस्ट चल रहा है',
      emptyTitle: 'अभी कोई कार्ट लाइव नहीं है',
      emptyBody: 'कार्ट लाइव करें ताकि ग्राहक उसे देखें और आप उससे कमाई शुरू करें।',
    },
    drafts: {
      title: 'ड्राफ़्ट कार्ट',
      emptyTitle: 'कोई ड्राफ़्ट कार्ट नहीं',
      emptyBody: 'शुरू से या टेम्पलेट से कार्ट बनाएँ। लाइव होने पर ही ग्राहक उसे देखते हैं।',
    },
    columns: {
      name: 'कार्ट का नाम',
      opens: 'कार्ट खुले',
      conversion: 'कार्ट कन्वर्ज़न (%)',
      revenue: 'जुड़ी कमाई (₹)',
      actions: 'काम',
    },
    badge: {
      main: 'लाइव',
      test: (percent: number) => `टेस्ट · ${percent}% विज़िटर`,
      control: 'टेस्ट · कंट्रोल',
    },
    actions: {
      edit: 'बदलें',
      preview: 'अपने स्टोर पर देखें',
      duplicate: 'कॉपी बनाएँ',
      rename: 'नाम बदलें',
      test: 'लाइव कार्ट के सामने टेस्ट करें',
      activate: 'लाइव करें',
      deactivate: 'स्टोर से हटाएँ',
      endTest: 'टेस्ट खत्म करें',
      delete: 'हटाएँ',
    },
    create: {
      button: 'कार्ट बनाएँ',
      scratch: 'शुरू से बनाएँ',
      templates: 'टेम्पलेट से बनाएँ',
      newName: 'नया कार्ट',
      layouts: {
        classic: 'क्लासिक',
        compact: 'कॉम्पैक्ट',
        upsellFirst: 'अपसेल पहले',
        side: 'साइड पैनल',
        minimal: 'मिनिमल',
      },
    },
    done: {
      created: 'कार्ट बन गया',
      duplicated: 'कार्ट की कॉपी बन गई',
      renamed: 'कार्ट का नाम बदल गया',
      activated: 'कार्ट आपके स्टोर पर लाइव है',
      deactivated: 'कार्ट स्टोर से हट गया',
      deleted: 'कार्ट हट गया',
      testStarted: 'टेस्ट शुरू हो गया',
    },
    renameDialog: {
      title: 'कार्ट का नाम बदलें',
      label: 'कार्ट का नाम',
      save: 'सेव करें',
    },
    deleteDialog: {
      title: (name: string) => `${name} हटाएँ?`,
      body: 'कार्ट और उसका डिज़ाइन हमेशा के लिए चला जाएगा। उसके आँकड़े Analytics में रहेंगे।',
      confirm: 'कार्ट हटाएँ',
    },
    activateDialog: {
      title: (name: string) => `${name} लाइव करें?`,
      body: 'अब से ग्राहकों को यही कार्ट दिखेगा। अभी लाइव कार्ट ड्राफ़्ट में चला जाएगा, और इनाम की छूट इस कार्ट की हो जाएगी।',
      confirm: 'लाइव करें',
    },
    testDialog: {
      title: 'A/B टेस्ट बनाएँ',
      body: 'अपने विज़िटर को लाइव कार्ट और दूसरे कार्ट में बाँटें और देखें कि कौन ज़्यादा कमाता है। चेकआउट पर दोनों कार्ट एक जैसे इनाम और ऑफ़र देते हैं: सिर्फ़ लुक, शब्द और अपसेल अलग होते हैं।',
      cart: 'टेस्ट करने वाला कार्ट',
      copyOfLive: 'लाइव कार्ट की कॉपी',
      traffic: 'टेस्ट कार्ट देखने वाले विज़िटर',
      trafficHelp:
        'सिर्फ़ उन विज़िटर को बाँटा जाता है जिन्होंने analytics के लिए हाँ कहा; बाकी सबको लाइव कार्ट दिखता है।',
      start: 'टेस्ट शुरू करें',
    },
  }),
]
