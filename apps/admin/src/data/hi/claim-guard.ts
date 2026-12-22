import { claimGuardContent } from '@/data/claim-guard'
import { translation } from '@/lib/i18n'

export default [
  translation(claimGuardContent, {
    block: {
      block: 'क्लेम से रोकें',
      unblock: 'क्लेम फिर से चालू करें',
      blocked: 'क्लेम से रोका गया',
      blockedBy: (by: string | null, on: string) =>
        by ? `${on} को ${by} ने क्लेम से रोका` : `${on} को क्लेम से रोका गया`,
      hint: 'वे ऑनलाइन वारंटी क्लेम नहीं कर सकते। दुकान उनसे आपसे संपर्क करने को कहती है। आप फिर भी उनके लिए क्लेम बना सकते हैं।',
      confirmTitle: 'इस ग्राहक को क्लेम से रोकें?',
      confirmBody:
        'उन्हें क्लेम फ़ॉर्म की जगह "कृपया हमसे संपर्क करें" दिखेगा। उनके खुले क्लेम जैसे हैं वैसे रहेंगे। आप कभी भी क्लेम फिर से चालू कर सकते हैं।',
      confirm: 'क्लेम से रोकें',
      cancel: 'रद्द करें',
      doneBlocked: 'क्लेम से रोका गया',
      doneUnblocked: 'क्लेम फिर से चालू',
      failed: 'यह नहीं हुआ। कृपया फिर से कोशिश करें।',
      title: 'वारंटी क्लेम',
      on: 'ऑनलाइन वारंटी क्लेम कर सकते हैं',
    },
    risk: {
      badge: 'इस ग्राहक को जांचें',
      counts: (claims: number, returns: number) =>
        `पिछले 12 महीनों में ${claims} क्लेम और ${returns} रिटर्न`,
    },
    limit: {
      on: 'हर ग्राहक के क्लेम सीमित करें',
      onHint: 'सीमा के बाद दुकान उनसे आपसे संपर्क करने को कहती है। आप फिर भी उनके लिए क्लेम बना सकते हैं।',
      atMost: 'ज़्यादा से ज़्यादा',
      claims: 'क्लेम',
      within: 'इतने',
      months: 'महीनों में',
    },
    media: {
      open: (n: number) => `फ़ोटो ${n} खोलें`,
      openVideo: (n: number) => `वीडियो ${n} चलाएं`,
      viewer: 'फ़ोटो और वीडियो',
      counter: (n: number, of: number) => `${of} में से ${n}`,
      previous: 'पिछला',
      next: 'अगला',
      openNewTab: 'नए टैब में खोलें',
      links: 'ग्राहक के जोड़े लिंक',
    },
  }),
]
