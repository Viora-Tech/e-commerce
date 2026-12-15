import { gstInvoiceBulkRefreshContent, gstInvoiceRefreshContent } from '@/data/gst-invoice-refresh'
import { translation } from '@/lib/i18n'

export default [
  translation(gstInvoiceRefreshContent, {
    title: 'प्रोडक्ट से GST',
    body: 'ऑर्डर में वही GST रहता है जिस पर वह ऑर्डर हुआ था। अगर आपने बाद में Charge GST चालू किया है या GST दर या HSN बदला है, तो इस इनवॉइस को प्रोडक्ट की मौजूदा जानकारी से फिर बनाएँ। नंबर और तारीख़ वही रहते हैं; कीमत नहीं बदलती, सिर्फ़ कर योग्य मूल्य और GST में उसका बँटवारा बदलता है।',
    button: 'GST फिर से निकालें',
    done: (n) => (n === 0 ? 'पहले से प्रोडक्ट से मेल खाता है' : `${n} लाइन पर GST फिर से निकाला गया`),
  }),
  translation(gstInvoiceBulkRefreshContent, {
    button: 'GST फिर से निकालें',
    done: (updated, unchanged, skipped) =>
      [
        `${updated} इनवॉइस पर GST फिर से निकाला गया`,
        unchanged ? `${unchanged} पहले से मेल खाते थे` : null,
        skipped ? `${skipped} छोड़े गए (फ़ाइल हो चुके GSTR-1 में, रद्द, या टैक्स इनवॉइस नहीं)` : null,
      ]
        .filter(Boolean)
        .join(' · '),
  }),
]
