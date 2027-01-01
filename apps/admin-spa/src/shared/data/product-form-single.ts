/**
 * Copy for the Pricing and Inventory cards of a product with no options (Figma "Product · single
 * variant (29 Nov)", frames 1219:663 and 1219:1467). The rest of the form's copy is in
 * `product-form.ts`.
 */
export const productSingleContent = {
  pricing: {
    price: 'Price',
    /** The one help line under Price: a blank price is allowed (#913). */
    priceHelp: 'Leave blank to show "Price coming soon".',
    /** Opens the MRP dates panel; sits after "Save ₹X" under MRP. */
    scheduleDates: 'Schedule MRP dates',
    datesHeading: 'MRP dates',
    removeDates: 'Remove dates',
    profit: 'Profit',
    margin: 'Margin',
    /** Profit and Margin with no cost (or no price) to work them out from. */
    empty: '—',
  },
  inventory: {
    track: 'Track quantity',
    notTracked: 'Not tracked: stock is never counted down for this product.',
    location: 'Location',
    available: 'Available',
    /** The selling location's name while it loads, or when the member cannot read locations. */
    defaultLocation: 'Default location',
    keepSelling: 'Keep selling when out of stock',
    /** Under the ticked box: the tick turns on the product's pre-order. */
    keepSellingHelp: 'Shoppers can pre-order it. Set the ship date in Pre-order & launch below.',
    hasSku: 'This product has a SKU or barcode',
  },
}
