/** Hindi overlay for checkout's sold-out words (`data/checkout-sold-out.ts`): keys left out read in English. */
import type { checkoutSoldOutContent } from '../checkout-sold-out'

export const checkoutSoldOutContentHi: Partial<typeof checkoutSoldOutContent> = {
  gone: (title) => `${title} अभी-अभी बिक गया। ऑर्डर करने के लिए इसे हटाएँ। आपसे कोई रकम नहीं ली गई है।`,
  fewer: (title, left) =>
    `${title} के सिर्फ़ ${left} बचे हैं। ऑर्डर करने के लिए कार्ट में मात्रा कम करें। आपसे कोई रकम नहीं ली गई है।`,
  unknown: 'आपके ऑर्डर की कोई चीज़ अभी-अभी बिक गई। कृपया अपना कार्ट देखें। आपसे कोई रकम नहीं ली गई है।',
}
