import type { Overlay } from '@/lib/copy'
import type { homeCopy } from '../home'

export const homeHi: Overlay<typeof homeCopy> = {
  morning: 'सुप्रभात',
  afternoon: 'नमस्ते',
  evening: 'शुभ संध्या',
  salesToday: 'आज की बिक्री',
  live: 'लाइव',
  vsLastWeek: 'पिछले {day} के इसी समय से',
  weekdays: {
    sunday: 'रविवार',
    monday: 'सोमवार',
    tuesday: 'मंगलवार',
    wednesday: 'बुधवार',
    thursday: 'गुरुवार',
    friday: 'शुक्रवार',
    saturday: 'शनिवार',
  },
  orders: 'ऑर्डर',
  visitors: 'विज़िटर',
  conversion: 'कन्वर्ज़न',
  toShip: 'भेजने हैं',
  codToShip: 'COD भेजने हैं',
  outOfStock: 'स्टॉक खत्म',
  nextStep: 'अगला काम',
  shipTitle: '{n} ऑर्डर पैक करके भेजें',
  shipTitleOne: '1 ऑर्डर पैक करके भेजें',
  shipBody: 'उन्हें देखने के लिए ऑर्डर खोलें। फ़ोन से कूरियर बुकिंग अगली बार आएगी।',
  calmTitle: 'सब काम पूरा',
  calmBody: 'हर पेड ऑर्डर भेज दिया गया है। नए ऑर्डर यहां दिखेंगे।',
  salesHidden: 'आपके रोल में बिक्री नहीं दिखती। ज़रूरत हो तो मालिक से पूछें।',
}
