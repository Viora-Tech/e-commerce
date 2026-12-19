const LOCAL = /^https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?(?=\/|$)/i

/**
 * Points an address on this computer (`http://localhost:3200/…`) at `origin` instead. On a phone
 * "localhost" is the phone itself, so pictures saved with such an address never load there.
 */
export function swapLocalOrigin(url: string, origin: string): string {
  return url.replace(LOCAL, () => origin)
}
