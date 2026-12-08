import { sharedStockContent } from '@/data/shared-stock'
import { translation } from '@/lib/i18n'

export default [
  translation(sharedStockContent, {
    heading: 'साझा स्टॉक',
    help: 'इस वेरिएंट को किसी दूसरे वेरिएंट के स्टॉक से बेचें। हर बिक्री उतने पीस लेती है जितने आप तय करें, ताकि एक ही गिनती से हर पैक चले।',
    source: 'स्टॉक यहां से लेता है',
    own: 'अपना स्टॉक',
    multiplier: 'हर बिक्री में पीस',
    multiplierHelp: (source) => `इस वेरिएंट की एक बिक्री में ${source} के कितने पीस लगते हैं।`,
    save: 'साझा स्टॉक सेव करें',
    saved: 'साझा स्टॉक सेव हो गया',
    failed: 'साझा स्टॉक सेव नहीं हुआ',
    uses: (n, source) => `हर बिक्री में ${source} के ${n} पीस लगते हैं।`,
    canSell: (n) => `अभी ${n} बेच सकते हैं।`,
    noOptions: 'इस प्रोडक्ट के दूसरे वेरिएंट कहीं और से स्टॉक लेते हैं, इसलिए कोई चुना नहीं जा सकता।',
    isSource: (n) => `${n} दूसरे वेरिएंट इससे स्टॉक लेते हैं, इसलिए इसका अपना स्टॉक रहता है।`,
    badMultiplier: 'हर बिक्री में पीस एक पूरी संख्या हो, 1 या ज़्यादा।',
  }),
]
