import type { Overlay } from '@/lib/copy'
import type { commonCopy } from '../common'

export const commonHi: Overlay<typeof commonCopy> = {
  tabs: {
    home: 'होम',
    orders: 'ऑर्डर',
    products: 'प्रोडक्ट',
    search: 'खोजें',
    store: 'स्टोर',
  },
  ordersWaiting: 'कुछ ऑर्डर भेजने बाकी हैं',
  customers: 'ग्राहक',
  customersBody: 'ग्राहकों की सूची और प्रोफ़ाइल अगली बार ऐप में आएंगी।',
  products: 'प्रोडक्ट',
  productsBody: 'कीमत, स्टॉक और फ़ोटो बदलना अगली बार ऐप में आएगा।',
  search: 'खोजें',
  searchBody: 'ऑर्डर, प्रोडक्ट और ग्राहकों में खोज अगली बार आएगी।',
  back: 'वापस',
  cancel: 'रद्द करें',
  retry: 'फिर से कोशिश करें',
  loadFailed: 'यह लोड नहीं हो सका। अपना इंटरनेट देखें।',
  comingSoon: 'जल्द आ रहा है',
  comingSoonBody: 'ऐप का यह हिस्सा बन रहा है। अभी के लिए कंप्यूटर पर Koomerce इस्तेमाल करें।',
}
