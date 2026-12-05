/** Switching markets: the "Shopping from …?" pop-up shown to visitors from another market's country. */
export const marketSuggestionContent = {
  label: 'Shopping region',
  question: (country: string) => `Shopping from ${country}?`,
  body: (currency: string) => `See prices in ${currency} and shop in your own market.`,
  /** The market's name in the buttons, from its country ("United States store"). */
  store: (country: string) => `${country} store`,
  switch: (store: string, symbol: string) => `Continue to ${store} (${symbol})`,
  stay: (store: string, symbol: string) => `Stay on ${store} (${symbol})`,
  close: 'Close',
}
