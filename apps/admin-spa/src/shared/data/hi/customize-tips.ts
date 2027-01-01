import { customizeTipsContent } from '@/data/customize-tips'
import { translation } from '@/lib/i18n'

export default [
  translation(customizeTipsContent, {
    sections: {
      title: 'चुनें कि क्या बदलना है',
      body: 'इस पेज के सेक्शन और ब्लॉक यहाँ हैं। किसी पर क्लिक करें, उसकी सेटिंग्स दाईं ओर दिखेंगी।',
    },
    settings: {
      title: 'उसकी सेटिंग्स बदलें',
      body: 'चुने हुए हिस्से के शब्द, तस्वीरें और रंग यहाँ बदलते हैं। हर बदलाव पेज पर तुरंत दिखता है।',
    },
    save: {
      title: 'अपना काम सेव करें',
      body: 'बदलाव सेव करने के बाद ही स्टोर पर दिखते हैं। ड्राफ़्ट थीम के लिए “पब्लिश” तीर के पीछे है।',
    },
    count: (n, total) => `${total} में से ${n}`,
    skip: 'छोड़ें',
    next: 'आगे',
    done: 'हो गया',
    again: 'टिप्स फिर दिखाएँ',
  }),
]
