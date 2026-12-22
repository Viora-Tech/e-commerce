import { claimMessagesContent } from '@/data/claim-messages'
import { translation } from '@/lib/i18n'

export default [
  translation(claimMessagesContent, {
    title: 'मैसेज',
    intro: 'यहां ग्राहक को लिखें। उन्हें ईमेल मिलता है और वे अपने क्लेम पेज पर जवाब दे सकते हैं।',
    empty: 'अभी कोई मैसेज नहीं।',
    you: 'आपकी टीम',
    customer: 'ग्राहक',
    unread: (n) => (n === 1 ? '1 नया जवाब' : `${n} नए जवाब`),
    label: 'ग्राहक को मैसेज',
    placeholder: 'जैसे: हमें आपका सामान मिल गया है और हम उसे जांच रहे हैं।',
    left: (n) => `${n} अक्षर बाकी`,
    send: 'भेजें',
    sending: 'भेजा जा रहा है',
    sent: 'मैसेज भेजा गया। ग्राहक को ईमेल मिलता है।',
    failed: 'मैसेज नहीं गया। फिर से कोशिश करें।',
    statuses: {
      approved: 'क्लेम मंज़ूर',
      refused: 'क्लेम नामंज़ूर',
      received: 'सामान मिल गया',
      repaired: 'सामान ठीक किया गया',
      replaced: 'बदला हुआ सामान भेजा जा रहा है',
      refunded: 'पैसे वापस भेजे गए',
      sent_back: 'सामान वापस भेजा गया',
      settled: 'क्लेम पूरा हुआ',
      cancelled: 'क्लेम रद्द',
    },
  }),
]
