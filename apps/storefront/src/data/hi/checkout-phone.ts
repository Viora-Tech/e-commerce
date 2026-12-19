/** Hindi for the checkout's phone code step (`data/checkout-phone.ts`). */
import type { CheckoutPhoneCopy } from '../checkout-phone'

export const checkoutPhoneContentHi: CheckoutPhoneCopy = {
  number: {
    title: 'आपका मोबाइल नंबर',
    body: 'डिलीवरी की जानकारी के लिए। यहाँ पहले ऑर्डर किया है? हम आपका पता भर सकते हैं।',
    label: 'मोबाइल नंबर',
    placeholder: '98765 43210',
    noNumber: 'भारतीय मोबाइल नंबर नहीं है?',
    useEmail: 'ईमेल इस्तेमाल करें',
    sending: 'कोड भेज रहे हैं…',
  },
  useMobile: 'मोबाइल नंबर इस्तेमाल करें',
  code: {
    title: {
      whatsapp: 'हमने WhatsApp पर कोड भेजा है',
      sms: 'हमने SMS से कोड भेजा है',
      wait: 'हमने अभी-अभी कोड भेजा है',
      wrong: 'कोड जाँचें',
      locked: 'कई बार गलत कोड डाला गया',
      failed: 'हम कोड नहीं भेज पाए',
    },
    to: (phone: string) => `${phone} पर`,
    change: 'बदलें',
    changeLabel: 'अपना मोबाइल नंबर बदलें',
    label: 'छह अंकों का कोड',
    smsInstead: 'SMS से भेजें',
    whatsappAgain: 'WhatsApp पर नया कोड भेजें',
    smsAgain: 'SMS से नया कोड भेजें',
    inTime: (time: string) => `${time} में`,
    note: 'कोड सिर्फ़ आपका सेव किया हुआ पता भरता है। आप इसके बिना भी ऑर्डर कर सकते हैं।',
    failedNote: 'आप फिर भी ऑर्डर कर सकते हैं। कोड के बिना आगे बढ़ें और अपना पता लिखें।',
    wrong: 'यह कोड गलत है या इसका समय खत्म हो गया है। फिर कोशिश करें या नया कोड लें।',
    check: 'कोड जाँचें',
    checking: 'जाँच रहे हैं…',
    skip: 'कोड के बिना आगे बढ़ें',
  },
  saved: {
    title: 'इस पते पर डिलीवर करें?',
    body: 'इस दुकान में आपके पिछले ऑर्डर से।',
    change: 'पता बदलें',
    useSaved: 'पिछले ऑर्डर वाला पता इस्तेमाल करें',
    deliver: 'यहाँ डिलीवर करें',
  },
  address: {
    body: 'PIN कोड से शुरू करें। शहर और राज्य हम भर देंगे।',
  },
}
