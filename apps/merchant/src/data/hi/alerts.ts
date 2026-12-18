import type { Overlay } from '@/lib/copy'
import type { alertsCopy } from '../alerts'

export const alertsHi: Overlay<typeof alertsCopy> = {
  eyebrow: 'ऑर्डर अलर्ट',
  orderAlerts: 'ऑर्डर अलर्ट',
  orderAlertsBody: 'हर नए ऑर्डर पर नोटिफ़िकेशन, ऐप बंद हो तब भी।',
  sound: 'आवाज़',
  testButton: 'अलर्ट आज़माएँ',
  testBody: 'इस फ़ोन पर सिक्के की आवाज़ और एक नमूना अलर्ट।',
  testText: '₹2,499 · Asha (नमूना)',
  soundBody: 'ऑर्डर आने पर सिक्के की आवाज़।',
  minAmount: 'सिर्फ़ इससे ऊपर के ऑर्डर',
  minAmountBody: 'हर ऑर्डर के लिए खाली छोड़ें।',
  minAmountPlaceholder: 'कोई भी रकम',
  blocked: 'इस फ़ोन पर Koomerce के नोटिफ़िकेशन बंद हैं।',
  openSettings: 'सेटिंग्स खोलें',
  saveFailed: 'सेव नहीं हुआ। इंटरनेट देखें।',
  channelName: 'नए ऑर्डर',
  channelSilentName: 'नए ऑर्डर (बिना आवाज़)',
}
