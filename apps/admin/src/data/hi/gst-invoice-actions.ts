import { gstInvoiceActionsContent } from '@/data/gst-invoice-actions'
import { translation } from '@/lib/i18n'

export default [
  translation(gstInvoiceActionsContent, {
    detail: {
      email: 'खरीदार को ईमेल करें',
      noEmail: 'इस ऑर्डर में कोई ईमेल पता नहीं है',
      sending: 'इनवॉइस ईमेल हो रहा है',
      sent: (email) => `इनवॉइस ${email} पर ईमेल हुआ`,
      queued: 'इनवॉइस खरीदार को भेजा जा रहा है',
      failed: 'इनवॉइस ईमेल नहीं हो सका',
      more: 'और कार्रवाइयाँ',
      edit: 'इनवॉइस बदलें',
      editUntil: (due) => `इस महीने का GSTR-1 फ़ाइल होने तक (आख़िरी तारीख़ ${due})`,
      testCopy: 'मुझे एक टेस्ट कॉपी भेजें',
      testCopyNote: 'सिर्फ़ आपके ईमेल पर, खरीदार को कभी नहीं',
      testSending: 'टेस्ट कॉपी भेजी जा रही है',
      testSent: (email) => `टेस्ट कॉपी ${email} पर भेजी गई`,
      testQueued: (email) => `टेस्ट कॉपी ${email} पर भेजी जा रही है`,
      testFailed: 'टेस्ट कॉपी नहीं भेजी जा सकी',
    },
    bulk: {
      more: 'और कार्रवाइयाँ',
      noPdf: 'चुने गए किसी भी इनवॉइस की PDF नहीं है। दर्ज किए गए इनवॉइस के लिए पहले PDF बनाएँ।',
      leftOut: (n) => `बिना PDF वाले ${n} दर्ज इनवॉइस छोड़ दिए गए`,
    },
    queueBulk: {
      remove: 'कतार से हटाएँ',
    },
  }),
]
