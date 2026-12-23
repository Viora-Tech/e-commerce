/** Hindi overlay for My Orders' tabs, cards and step bar (`data/account-orders.ts`): keys left out read in English. */
import type { AccountOrdersContent } from '../account-orders'

export const accountOrdersContentHi: Partial<AccountOrdersContent> = {
  intro: 'जो रास्ते में है उसे ट्रैक करें, या जो पहुँच गया है उसका रिव्यू दें और फिर से खरीदें।',
  tabsLabel: 'ऑर्डर',
  tabs: {
    active: 'चालू',
    completed: 'पूरे हुए',
  },
  emptyTab: {
    active: 'अभी कुछ भी रास्ते में नहीं है।',
    completed: 'डिलीवर होने के बाद ऑर्डर यहाँ दिखेंगे।',
  },
  more: (n) => `और ${n} आइटम`,
  actions: {
    track: 'ऑर्डर ट्रैक करें',
    view: 'ऑर्डर देखें',
    help: 'मदद लें',
    review: 'रिव्यू लिखें',
    buyAgain: 'फिर से खरीदें',
  },
  steps: {
    label: 'डिलीवरी की स्थिति',
    packed: 'पैक हुआ',
    shipped: 'भेजा गया',
    outForDelivery: 'डिलीवरी के लिए निकला',
    delivered: 'डिलीवर हुआ',
    current: 'अभी का चरण',
  },
  cancelledLine: 'ऑर्डर रद्द हुआ',
  returningLine: 'हमारे पास वापस आ रहा है',
}
