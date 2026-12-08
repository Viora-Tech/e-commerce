/** The variant page's Shared stock card: a pack variant that takes its stock from another one. */
export const sharedStockContent = {
  heading: 'Shared stock',
  help: "Sell this variant from another variant's stock. Each sale uses the pieces you set, so one count runs every pack size.",
  source: 'Takes stock from',
  /** The Select's first item: the variant keeps its own count. */
  own: 'Its own stock',
  multiplier: 'Pieces per sale',
  multiplierHelp: (source: string) => `How many ${source} one sale of this variant uses.`,
  save: 'Save shared stock',
  saved: 'Shared stock saved',
  failed: 'Shared stock was not saved',
  /** Shown instead of the stock field on the Inventory card while linked. */
  uses: (n: string, source: string) => `Uses ${n} pieces of ${source} per sale.`,
  canSell: (n: string) => `Can sell ${n} now.`,
  /** Only variants that hold their own stock can be picked. */
  noOptions:
    'Other variants of this product take stock from somewhere else, so none can be picked.',
  /** This variant is itself the source for others. */
  isSource: (n: string) =>
    `${n} other variants take stock from this one, so it keeps its own stock.`,
  badMultiplier: 'Pieces per sale must be a whole number, 1 or more.',
}
