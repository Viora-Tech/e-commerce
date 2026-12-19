import { apiOrigin } from './config'
import { swapLocalOrigin } from './local-origin'

/**
 * The address to load a picture from the server with. Only in development does it change: a
 * localhost address becomes the computer the app talks to (src/lib/config.ts).
 */
export function photoUrl(url: string): string {
  return __DEV__ ? swapLocalOrigin(url, apiOrigin()) : url
}
