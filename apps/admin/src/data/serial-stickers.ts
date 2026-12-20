/** Copy for "Make numbers and print stickers": our own serial numbers, from Receive items and Missing serials. */
import type { StickerPaper, StickerSize } from '@commerce/invoices/stickers'

export const serialStickersContent = {
  open: 'Make numbers and print stickers',
  again: 'Print again',
  title: 'Make numbers and print stickers',
  body: (name: string) =>
    `${name}. Each unit gets its own number. Stick one on each box, then scan it like any serial.`,
  prefix: 'Prefix',
  prefixHelp: 'Short is easier to scan.',
  prefixProblem: {
    empty: 'Type a prefix.',
    letters: 'Use letters, digits and dashes only.',
    long: 'This prefix is too long.',
  },
  tooWide: (max: number) =>
    `Too long for this sticker. Use up to ${max} characters, or a larger sticker.`,
  count: 'How many',
  countHelp: (n: number) => `${n} ${n === 1 ? 'unit has' : 'units have'} no number.`,
  countProblem: (max: number) => `Enter 1 to ${max}.`,
  size: 'Sticker size',
  sizes: {
    '40x20': '40 × 20 mm',
    '50x25': '50 × 25 mm',
    '75x50': '75 × 50 mm',
  } satisfies Record<StickerSize, string>,
  paper: 'Print on',
  papers: {
    label: (n: number) => `Label printer, 4 × 6 in · ${n} on a page`,
    roll: () => 'Sticker roll · one sticker on a page',
    a4: (n: number) => `A4 paper · ${n} on a page`,
  } satisfies Record<StickerPaper, (n: number) => string>,
  note: 'Printing again keeps the same numbers. A number is never used twice. Your stock count does not change.',
  madeNote: (n: number) =>
    `${n} ${n === 1 ? 'number' : 'numbers'} made. In the print window, choose Actual size or 100%, or the stickers will not fit.`,
  preview: 'Preview',
  range: (first: string, last: string) => (first === last ? first : `${first} to ${last}`),
  pages: (n: number, pages: number) =>
    `${n} ${n === 1 ? 'sticker' : 'stickers'} on ${pages} ${pages === 1 ? 'page' : 'pages'}`,
  submit: (n: number) => `Make and print ${n}`,
  close: 'Done',
  scan: 'Scan serials instead',
  making: 'Making the stickers…',
  failed: 'Could not make the numbers. Try again.',
  printFailed: 'Your numbers are made, but the stickers did not open. Use Print again.',
}
