/**
 * When a clip that would play by itself stays on its poster instead: the shopper's browser asked
 * to save data (Data Saver, Lite mode) or the connection is 2G. A looping 5 MB clip there costs
 * money and slows everything else on the page. Browsers without the Network Information API
 * (Safari, Firefox) always play.
 */

type NetworkInfo = { saveData?: boolean; effectiveType?: string }

/** Pure rule, for tests: save-data on, or a 2G connection. */
export function isLightOnData(info: NetworkInfo | undefined): boolean {
  if (!info) return false
  return info.saveData === true || info.effectiveType === '2g' || info.effectiveType === 'slow-2g'
}

/** Whether this browser's connection asks for no autoplaying clips (see `isLightOnData`). */
export function lightOnData(): boolean {
  if (typeof navigator === 'undefined') return false
  return isLightOnData((navigator as Navigator & { connection?: NetworkInfo }).connection)
}
