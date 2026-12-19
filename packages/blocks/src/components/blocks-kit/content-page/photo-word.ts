/** Digits as a grid five squares wide and seven tall, for a number spelled in pictures. Pure. */
const DIGITS: Record<string, string> = {
  '0': '01110 10001 10011 10101 11001 10001 01110',
  '1': '00100 01100 00100 00100 00100 00100 01110',
  '2': '01110 10001 00001 00110 01000 10000 11111',
  '3': '11110 00001 00001 01110 00001 00001 11110',
  '4': '10010 10010 10010 11111 00010 00010 00010',
  '5': '11111 10000 11110 00001 00001 10001 01110',
  '6': '01110 10000 10000 11110 10001 10001 01110',
  '7': '11111 00001 00010 00100 01000 01000 01000',
  '8': '01110 10001 10001 01110 10001 10001 01110',
  '9': '01110 10001 10001 01111 00001 00001 01110',
}

export type PhotoCell = {
  key: string
  /** Its place among the filled squares; null for a gap. */
  at: number | null
}

/** Each digit of `word` as its squares, the filled ones counted through the whole word. */
export function photoWord(word: string): { key: string; cells: PhotoCell[] }[] {
  let at = 0
  return Array.from(word).flatMap((digit, d) => {
    const bits = DIGITS[digit]?.replaceAll(' ', '')
    if (!bits) return []
    const cells = Array.from(bits).map((bit, i) => ({
      key: `${d}-${i}`,
      at: bit === '1' ? at++ : null,
    }))
    return [{ key: `${d}-${digit}`, cells }]
  })
}
