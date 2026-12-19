import type { Overlay } from '@/lib/copy'
import type { scanCopy } from '../scan'

export const scanHi: Overlay<typeof scanCopy> = {
  eyebrow: 'स्टॉक जोड़ें',
  title: 'बारकोड स्कैन करें',
  close: 'स्कैनर बंद करें',
  torch: 'टॉर्च',
  hint: 'फ़ोन स्थिर रखें · कोड अपने आप पढ़ा जाएगा',
  open: 'कैमरे से स्कैन करें',
  type: 'कोड लिखें',
  again: 'फिर से स्कैन करें',
  another: 'कुछ और स्कैन करें',
  next: 'अगला स्कैन करें',
  notProductTitle: 'यह प्रोडक्ट का कोड नहीं है',
  notProductBody: 'इसमें बारकोड या SKU से कहीं ज़्यादा लिखा है। दूसरा लेबल स्कैन करें।',
  ask: {
    title: 'कैमरे से स्कैन करें',
    body: 'कैमरा लेबल का बारकोड पढ़कर प्रोडक्ट खोजता है। कोई फ़ोटो नहीं ली जाती, न रखी जाती है।',
    button: 'आगे बढ़ें',
    refusedTitle: 'कैमरा बंद है',
    refusedBody: 'स्कैन करने के लिए फ़ोन की सेटिंग में इस ऐप का कैमरा चालू करें। आप कोड लिख भी सकते हैं।',
    settings: 'सेटिंग खोलें',
    brokenTitle: 'कैमरा चालू नहीं हुआ',
    brokenBody: 'हो सकता है कोई और ऐप उसे चला रहा हो। फिर कोशिश करें, या कोड लिखें।',
  },
}
