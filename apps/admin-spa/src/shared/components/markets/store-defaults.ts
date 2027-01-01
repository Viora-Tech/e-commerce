/**
 * What every market starts from, for the Graph view and the New market page. Each part is read
 * with its own permission; a member who cannot see one gets null and the card says less.
 */
export type StoreDefaults = {
  productCount: number | null
  discountCount: number | null
  legalName: string | null
  gstRatePercent: number | null
}
