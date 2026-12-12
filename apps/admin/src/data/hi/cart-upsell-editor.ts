import { cartUpsellEditorContent } from '@/data/cart-upsell-editor'
import { translation } from '@/lib/i18n'

export default [
  translation(cartUpsellEditorContent, {
    bar: {
      back: 'सभी कार्ट',
      switchCart: 'कार्ट बदलें',
      rename: 'कार्ट का नाम बदलें',
      status: {
        draft: 'ड्राफ़्ट',
        live: 'लाइव',
        changes: 'लाइव · बदलाव पब्लिश नहीं हुए',
        test: 'टेस्ट',
      },
      showItems: 'कार्ट में आइटम दिखाएँ',
      preview: 'स्टोर में देखें',
      previewFailed: 'प्रीव्यू लिंक नहीं बन सका',
      renameFailed: 'कार्ट का नाम नहीं बदल सका',
      publish: 'पब्लिश करें',
      makeLive: 'लाइव करें',
    },
    version: {
      label: 'कार्ट वर्ज़न',
      draft: 'चालू ड्राफ़्ट (अभी का)',
      live: 'लाइव वर्ज़न',
      liveHelp: 'ड्राफ़्ट को फिर से वहीं से शुरू करता है जो ग्राहक अभी देखते हैं। रखने के लिए ड्राफ़्ट सेव करें।',
      noLive: 'अभी पब्लिश नहीं हुआ',
    },
    groups: { general: 'सामान्य', body: 'बॉडी', footer: 'फ़ुटर', more: 'सेटिंग्स' },
    sections: {
      design: 'डिज़ाइन',
      settings: 'हेडर',
      announcement: 'घोषणाएँ',
      timer: 'काउंटडाउन टाइमर',
      rewards: 'टियर वाले इनाम',
      recommendations: 'सुझाव',
      lineItems: 'कार्ट आइटम',
      upsells: 'अपसेल',
      notes: 'अतिरिक्त नोट',
      addons: 'ऐड-ऑन',
      discountCode: 'डिस्काउंट कोड',
      savings: 'आपकी बचत',
      subtotal: 'कार्ट सारांश',
      trust: 'भरोसे के बैज',
      paymentIcons: 'पेमेंट आइकन',
      checkout: 'चेकआउट बटन',
      code: 'कस्टम कोड',
    },
    hiddenIcon: (name: string) => `${name} बंद है`,
    module: {
      active: 'चालू',
      disabled: 'बंद',
      alwaysOn: 'हमेशा चालू',
      enable: 'चालू करें',
      disable: 'बंद करें',
    },
    recommendations: {
      intro:
        'खाली कार्ट पर दिखने वाले प्रोडक्ट, ताकि कार्ट खोलने वाले ग्राहक को आगे का रास्ता मिले। ये आपकी अपसेल पसंद से या ऑटोमैटिक पर सबसे अच्छे मेल से आते हैं।',
      title: 'हेडिंग',
    },
    notes: {
      intro:
        'ऑर्डर के साथ नोट लिखने का बॉक्स। ग्राहक ने जो लिखा, चेकआउट का ऑर्डर नोट उसी से शुरू होता है (Settings, Checkout में ऑर्डर नोट चालू करें)।',
      title: 'नोट का शीर्षक',
      placeholder: 'नोट का प्लेसहोल्डर',
    },
    code: {
      css: 'कस्टम CSS',
      html: 'कस्टम HTML',
      cssHelp:
        'नियम सिर्फ़ कार्ट ड्रॉअर के अंदर लगते हैं। Imports और url() हटा दिए जाते हैं। ड्रॉअर की classes इस्तेमाल करें, जैसे .cu-drawer h2।',
      htmlHelp:
        'कार्ट की सूची के नीचे दिखता है। टेक्स्ट, लिंक, तस्वीरें और YouTube या Vimeo वीडियो रहते हैं; scripts, styles और forms हटा दिए जाते हैं।',
      notCss: 'यह बॉक्स सिर्फ़ CSS के लिए है। टेक्स्ट के लिए Custom HTML या Announcements इस्तेमाल करें।',
    },
    notYet: {
      title: 'इस कार्ट में नहीं',
      body: 'सब्सक्रिप्शन अपग्रेड के लिए सब्सक्रिप्शन पर बिकने वाले प्रोडक्ट चाहिए, जो आपके स्टोर में नहीं हैं। एक्सप्रेस पेमेंट (एक टैप UPI) चेकआउट में सबसे ऊपर है, जहाँ पता भरा जाता है।',
    },
  }),
]
