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
  products: 'प्रोडक्ट',
  search: 'खोजें',
  back: 'वापस',
  cancel: 'रद्द करें',
  more: 'और',
  close: 'बंद करें',
  openBrowser: 'ब्राउज़र में खोलें',
  noBrowser: 'यह इस फ़ोन पर नहीं खुल सका।',
  retry: 'फिर से कोशिश करें',
  loadFailed: 'यह लोड नहीं हो सका। अपना इंटरनेट देखें।',
}
