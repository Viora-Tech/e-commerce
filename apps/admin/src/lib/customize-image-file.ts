/**
 * A picture's file name as the merchant knows it, read from its address: without the folder, the
 * query and the id our uploads put in front ("01a1…-hero-1.jpg" is "hero-1.jpg").
 */
export function imageFileName(url: string): string {
  const path = url.split(/[?#]/)[0] ?? ''
  const last = path.split('/').pop() ?? ''
  let name = last
  try {
    name = decodeURIComponent(last)
  } catch {
    name = last
  }
  return name.replace(/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}-/i, '')
}
