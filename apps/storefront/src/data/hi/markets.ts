/** Hindi overlay for the market pop-up's words (`data/markets.ts`): keys left out read in English. */
import type { marketSuggestionContent } from '../markets'

export const marketSuggestionContentHi: Partial<typeof marketSuggestionContent> = {
  label: 'खरीदारी का क्षेत्र',
  question: (country) => `क्या आप ${country} से खरीदारी कर रहे हैं?`,
  body: (currency) => `कीमतें ${currency} में देखें और अपने ही बाज़ार में खरीदारी करें।`,
  store: (country) => `${country} स्टोर`,
  switch: (store, symbol) => `${store} पर जाएँ (${symbol})`,
  stay: (store, symbol) => `${store} पर ही रहें (${symbol})`,
  close: 'बंद करें',
}
