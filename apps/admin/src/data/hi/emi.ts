import { emiContent } from '@/data/emi'
import { translation } from '@/lib/i18n'

export default [
  translation(emiContent, {
    title: 'EMI और पे लेटर',
    subtitle: 'प्रोडक्ट की कीमत के ठीक नीचे ग्राहकों को दिखाएँ कि वे किश्तों में पेमेंट कर सकते हैं।',
    save: 'सेव करें',
    discard: 'छोड़ें',
    unsaved: 'बिना सेव किए बदलाव',
    saved: 'सेव हो गया',
    failed: 'सेव नहीं हो सका। फिर कोशिश करें।',
    status: {
      ready: 'चालू है। ग्राहक इसे प्रोडक्ट पेज पर देखते हैं।',
      off: 'बंद है। ग्राहकों को EMI ऑफ़र नहीं दिखते।',
      noProvider: 'नीचे कम से कम एक प्रोवाइडर चुनें, तभी ग्राहकों को EMI ऑफ़र दिखेगा।',
      notReady: 'चुने हुए प्रोवाइडर में से कोई अभी तैयार नहीं है। हर एक के नीचे लिखा है कि उसे क्या चाहिए।',
    },
    show: {
      title: 'प्रोडक्ट पेज',
      label: 'EMI ऑफ़र दिखाएँ',
      help: 'कीमत के नीचे “या ₹X/महीना” जोड़ता है, और सारे प्लान देखने के लिए View plans।',
    },
    providers: {
      title: 'EMI कौन देता है',
      help: 'जिसे दिखाना है उस पर टिक करें। कीमत के नीचे वाली लाइन में सबसे कम मासिक रकम वाले का नाम आता है।',
      options: {
        razorpay: {
          label: 'Razorpay EMI',
          help: 'Razorpay चेकआउट में कार्ड EMI और पे लेटर। प्लान की सूची में Razorpay का अपना ऑफ़र बॉक्स दिखता है, आपके बैंकों और ऑफ़र के साथ।',
        },
        snapmint: {
          label: 'Snapmint',
          help: 'UPI और डेबिट कार्ड पर EMI, क्रेडिट कार्ड की ज़रूरत नहीं। Snapmint ने आपके अकाउंट के लिए जो प्लान रखे हैं वही दिखते हैं, अभी देने वाले हिस्से के साथ।',
        },
        cashfree: {
          label: 'Cashfree EMI',
          help: 'Cashfree चेकआउट में कार्ड EMI और पे लेटर। एक आसान मासिक अनुमान दिखता है।',
        },
      },
      ready: 'तैयार',
      notConnected: (name: string) => `जुड़ा नहीं है। ${name} से पेमेंट शुरू होते ही यह दिखेगा।`,
      connectLink: (name: string) => `${name} जोड़ें`,
      emiOff: 'पहले चेकआउट पर EMI चालू करें, ताकि ग्राहक सच में किश्तों में पेमेंट कर सकें।',
      emiOffLink: 'पेमेंट सेटिंग खोलें',
      officialWidget: 'आपकी Razorpay key के साथ Razorpay का ऑफ़र बॉक्स इस्तेमाल हो रहा है।',
    },
    minPrice: {
      title: 'सबसे कम कीमत',
      label: 'इतनी कीमत से ऊपर के प्रोडक्ट पर ही दिखाएँ (₹)',
      help: 'इससे सस्ते प्रोडक्ट पर कुछ नहीं दिखता। ज़्यादातर लेंडर ₹1,000 से शुरू करते हैं।',
    },
    preview: {
      title: 'झलक',
      example: (price: string) => `${price} के प्रोडक्ट पर:`,
      line: (monthly: string) => `or from ${monthly}/month with EMI · View plans`,
      note: '12 महीनों का आसान अनुमान। Snapmint अपने प्लान दिखाता है, और आख़िरी प्लान चेकआउट पर बैंक या लेंडर तय करता है।',
    },
  }),
]
