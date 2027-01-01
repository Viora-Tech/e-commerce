import { resourcePickerContent } from '@/data/resource-picker'
import { translation } from '@/lib/i18n'

export default [
  translation(resourcePickerContent, {
    loading: 'लोड हो रहा है',
    failed: 'लिस्ट लोड नहीं हो पाई',
    retry: 'फिर से कोशिश करें',
    selectPage: 'दिख रहे सभी चुनें',
    selectedCount: (n) => `${n} चुने गए`,
    selectedWithVariants: (n, variants) => `${n} चुने गए · ${variants} वेरिएंट`,
    variantCount: (n) => `${n} वेरिएंट`,
    expand: 'वेरिएंट दिखाएं',
    collapse: 'वेरिएंट छिपाएं',
    clear: 'हटाएं',
    cancel: 'रद्द करें',
    done: 'हो गया',
    oneKind: 'यहां चुनने पर दूसरे टैब में चुना हुआ हट जाएगा।',
  }),
]
