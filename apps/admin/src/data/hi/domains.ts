import { siteConfig } from '@commerce/config/site'
import {
  domainBareGuideContent,
  domainCertificateContent,
  domainEdgeContent,
  domainStatusCardContent,
} from '@/data/domains'
import { translation } from '@/lib/i18n'

export default [
  translation(domainCertificateContent, {
    waitingDns:
      'DNS का इंतज़ार है। यह पता अभी हमारे सर्वर की ओर नहीं जा रहा। अपने रजिस्ट्रार पर इसका DNS रिकॉर्ड जोड़ें या ठीक करें। हम अपने आप जाँचते रहेंगे, या ठीक होने पर "सर्टिफ़िकेट दोबारा आज़माएँ" दबाएँ।',
    failed:
      'सर्टिफ़िकेट अभी नहीं बन पाया। DNS सही दिख रहा है, इसलिए हम अपने आप कोशिश करते रहेंगे। आप अभी भी दोबारा आज़मा सकते हैं।',
    badgeWaitingDns: 'DNS का इंतज़ार',
    badgeFailed: 'सर्टिफ़िकेट नहीं बना',
    retry: 'सर्टिफ़िकेट दोबारा आज़माएँ',
    retryBusy: 'दोबारा आज़मा रहे हैं',
    retryStarted: 'सर्टिफ़िकेट दोबारा आज़माया जा रहा है। इसमें लगभग एक मिनट लगता है।',
    retryFailed: 'सर्टिफ़िकेट दोबारा नहीं आज़माया जा सका',
    issuing: 'आपका सुरक्षा सर्टिफ़िकेट बन रहा है। इसमें कुछ मिनट लग सकते हैं।',
    retrying:
      'सुरक्षा सर्टिफ़िकेट बनने में सामान्य से ज़्यादा समय लग रहा है। हम अपने आप कोशिश करते रहेंगे। अगर एक घंटे में न हो, तो सपोर्ट से संपर्क करें।',
  }),
  translation(domainEdgeContent, {
    badgeHeld: 'किसी दूसरे होस्ट के पास है',
    held: 'यह डोमेन अभी भी किसी दूसरे होस्ट से जुड़ा है। इसे अपने पुराने स्टोर या वेबसाइट होस्ट से हटाएँ, कुछ मिनट रुकें, फिर "Verify connection" दबाएँ।',
    settling: 'हम अभी इस डोमेन की पुष्टि कर रहे हैं। हम हर कुछ मिनट में जाँचते हैं।',
    apexRedirects: (www: string) =>
      `यह पता विज़िटर को वही पेज रखते हुए ${www} पर भेजता है। ${www} को अपने स्टोर से जोड़ें और उसे अपना मुख्य डोमेन बनाएँ।`,
    apexDialog: (www: string) =>
      `हम ${www} को भी जोड़ेंगे। आपका स्टोर उसी पते पर चलता है, और यह पता विज़िटर को वहाँ भेजता है।`,
  }),
  translation(domainBareGuideContent, {
    heading: 'बिना www वाले डोमेन के रिकॉर्ड',
    body: 'ज़्यादातर रजिस्ट्रार बिना www वाले डोमेन पर CNAME नहीं लगाने देते, इसलिए उसे A रिकॉर्ड मिलता है और उसके www को CNAME। मालिकाना हक़ वाले रिकॉर्ड अगली स्क्रीन पर हैं।',
    apex: (host: string, value: string) => `${host}: A रिकॉर्ड, नाम @, वैल्यू ${value}`,
    www: (host: string, value: string) => `${host}: CNAME रिकॉर्ड, नाम www, वैल्यू ${value}`,
    aliasOk:
      'अगर आपका DNS होस्ट @ के लिए ALIAS या CNAME flattening देता है, तो A रिकॉर्ड की जगह उसे www वाली वैल्यू पर लगा सकते हैं।',
    aliasNo:
      'आपका DNS होस्ट ALIAS या CNAME flattening दे, तब भी A रिकॉर्ड ही लगाएँ: सिर्फ़ हमारा अपना पता ही बिना www वाले डोमेन से विज़िटर को www पर भेज सकता है।',
  }),
  translation(domainStatusCardContent, {
    connected: {
      title: 'आपका डोमेन जुड़ गया है',
      body: (host: string) => `ग्राहक ${host} पर आपके स्टोर तक पहुँच सकते हैं।`,
    },
    pending: {
      title: 'अपना डोमेन जोड़ना पूरा करें',
      body: 'अपने डोमेन रजिस्ट्रार पर DNS रिकॉर्ड जोड़ें। हम हर कुछ मिनट में जाँचते हैं, और यह पेज अपने आप अपडेट होता है।',
    },
    securing: {
      title: 'आपका डोमेन सुरक्षित किया जा रहा है',
      body: 'आपके DNS रिकॉर्ड सही हैं। हम SSL सर्टिफ़िकेट बना रहे हैं, इसमें कुछ मिनट लगते हैं।',
    },
    failed: {
      title: 'आपके डोमेन पर ध्यान देना है',
      body: 'किसी वजह से यह डोमेन नहीं जुड़ पाया। क्या ठीक करना है, यह देखने के लिए नीचे की जाँच खोलें।',
    },
    managedBy: (name: string) => `${name} द्वारा प्रबंधित`,
    platform: siteConfig.brand.name,
    targetInfo: 'डोमेन टारगेट और टाइप के बारे में',
  }),
]
