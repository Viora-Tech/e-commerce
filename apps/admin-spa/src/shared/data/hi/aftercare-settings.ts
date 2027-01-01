import { siteConfig } from '@commerce/config/site'
import { aftercareSettingsContent } from '@/data/aftercare-settings'
import { translation } from '@/lib/i18n'

export default [
  translation(aftercareSettingsContent, {
    days: 'दिन',
    exchange: {
      title: 'एक्सचेंज',
      on: 'ग्राहकों को एक्सचेंज मांगने दें',
      onHint: 'वे पैसे वापस लेने की जगह अपने ऑर्डर पेज पर नया सामान चुनते हैं।',
      window: 'डिलीवरी के कितने दिन बाद तक मांग सकते हैं?',
      free: 'हर ऑर्डर पर मुफ़्त एक्सचेंज',
      fee: 'उसके बाद की फ़ीस (₹)',
      feeHint: '0 का मतलब हमेशा मुफ़्त।',
      feeNote: 'फ़ीस अभी ऑनलाइन नहीं ली जाती: आप खुद लें और एक्सचेंज पर "पेमेंट मिला" करें।',
      when: 'नया सामान कब भेजते हैं?',
      whenOptions: {
        arrives: { label: 'पुराना पहुंचने के बाद', hint: 'पहले आप जांचते हैं' },
        picked_up: { label: 'कूरियर के उठाने के बाद', hint: 'कुछ दिन जल्दी' },
        straight_away: { label: 'तुरंत', hint: 'सबसे जल्दी, सबसे ज़्यादा जोखिम' },
      },
      whenHint: 'जल्दी भेजने पर हो सकता है पुराना सामान वापस न मिले।',
      hold: 'नया सामान स्टॉक में इतने दिन रखें',
      holdHint: 'रखे रहने तक कोई और नहीं खरीद सकता। उसके बाद यह फिर बिक्री पर आ जाता है।',
    },
    warranty: {
      title: 'वारंटी क्लेम',
      on: 'ग्राहकों को वारंटी क्लेम करने दें',
      onHint: 'उस सामान के लिए जो रिटर्न के दिन निकलने के बाद खराब हो जाए।',
      length: 'आम वारंटी अवधि',
      lengthHint: 'ऑर्डर डिलीवर होने के दिन से गिनी जाती है।',
      units: { days: 'दिन', months: 'महीने', years: 'साल' },
      unitLabel: 'दिन, महीने या साल',
      serial: 'सीरियल नंबर मांगें',
      serialHint: 'ग्राहक इसे क्लेम फ़ॉर्म पर लिखता है।',
      proof: 'आप क्या सबूत मांगते हैं?',
      proofOptions: {
        photos: 'फ़ोटो',
        video: 'दिक्कत का छोटा वीडियो',
        invoice: `इनवॉइस, जब ऑर्डर ${siteConfig.brand.name} में न हो`,
      },
    },
  }),
]
