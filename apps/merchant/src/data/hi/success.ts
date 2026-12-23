import type { Overlay } from '@/lib/copy'
import type { successCopy } from '../success'

export const successHi: Overlay<typeof successCopy> = {
  shipped: 'शिपमेंट बुक हो गया',
  orderMade: 'ऑर्डर #{n} बन गया',
  orderPaid: 'ऑर्डर #{n} बन गया और पेमेंट दर्ज हो गया',
  markedPaid: 'पेमेंट दर्ज हो गया',
  refunded: '{amount} रिफ़ंड हो गए',
  saved: 'बदलाव सेव हो गए',
  renamed: 'नाम बदल गया',
  stockSaved: 'स्टॉक सेव हो गया',
  deleted: '{name} डिलीट हो गया',
  closeHint: 'बंद करने के लिए टैप करें',
}
