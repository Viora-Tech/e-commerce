import { addTrackingContent } from '@/data/add-tracking'
import { translation } from '@/lib/i18n'

export default [
  translation(addTrackingContent, {
    title: 'ट्रैकिंग जोड़ें',
    body: 'ये आइटम पहले ही फ़ुलफ़िल हो चुके हैं। ट्रैकिंग जोड़ने से फ़ुलफ़िल होने की तारीख़ और स्टॉक नहीं बदलते।',
    trackingPlaceholder: 'पेस्ट करें या लिखें',
    cancel: 'रद्द करें',
    confirm: 'ट्रैकिंग जोड़ें',
    notify: 'ग्राहक को बताएँ',
    notifyHint: 'इस ट्रैकिंग नंबर के साथ "ऑर्डर शिप हुआ" मैसेज भेजता है।',
    done: 'ट्रैकिंग जुड़ गई',
    failed: 'ट्रैकिंग नहीं जुड़ पाई। फिर से कोशिश करें।',
  }),
]
