/** Every word a draft order to another country adds: country, region, postcode, market, export GST, rates. */
export const draftAbroadContent = {
  address: {
    country: 'Country/region',
    countrySearch: 'Search countries',
    countryNone: 'No country found',
    soldIn: 'Sold in your markets',
    otherCountries: 'Other countries',
    region: 'State, province or region',
    regionPlaceholder: 'Select state or province',
    regionOptional: 'State or region (optional)',
    postcode: 'Postal/ZIP code',
    postcodeOptional: 'Postal code (optional)',
    phone: 'Phone (with country code)',
  },
  market: {
    label: 'Market',
    loading: 'Finding the market…',
    sells: (name: string) => `Sells under the ${name} market`,
    currency: (currency: string) =>
      `Prices are charged in rupees, as at checkout. The customer sees them in ${currency}.`,
    approx: (amount: string) => `About ${amount} for the customer`,
    none: (country: string) => `No market sells to ${country} — create one in Markets`,
    noneHelp:
      'Add this country to a market to send the invoice or convert the draft. Checkout uses the same markets.',
    create: 'Create market',
    unsold: (market: string) =>
      `Some products on this draft are not sold in ${market}. Remove them, or add them to its catalog.`,
  },
  actions: {
    noMarket: (country: string) => `No market sells to ${country}`,
    notSold: 'Some products are not sold in this market',
    codAbroad: 'Cash on delivery is not offered for addresses outside India',
  },
  totals: {
    gstExport: 'GST 0% (export)',
    gstExportNote: 'Zero-rated under your LUT',
    igstExport: (rate: number | null) =>
      rate === null ? 'IGST (export)' : `IGST ${rate}% (export)`,
    igstExportNote: 'Paid on export and claimed back',
  },
  shipping: {
    rates: 'Rates for this address',
    loading: 'Getting rates…',
    custom: 'Custom rate',
    none: 'No shipping rate covers this address. Enter a custom rate.',
    courierUnavailable: 'The courier gave no price for this address. Enter a custom rate.',
    failed: 'Could not get rates. Enter a custom rate.',
    noAddress: 'Complete the shipping address to see its rates.',
    days: (min: number, max: number) => (min === max ? `${min} days` : `${min}–${max} days`),
    viaCourier: 'Live courier price',
  },
}
