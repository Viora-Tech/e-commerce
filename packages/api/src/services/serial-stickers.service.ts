/** Serial numbers: making our own numbers and the PDF of their stickers (`@commerce/invoices/stickers`). */
import { makeSerialNumbers, numbersToPrint, type StoreContext } from '@commerce/core'
import { cleanPrefix, makeNumber } from '@commerce/core/serials'
import { dayKey } from '@commerce/dates'
import { renderStickersToBuffer, StickerTooSmallError } from '@commerce/invoices/sticker-pdf'
import {
  type StickerPaper,
  type StickerSize,
  stickerBars,
  stickerName,
} from '@commerce/invoices/stickers'
import { ORPCError } from '@orpc/server'
import { serialRefusal } from './serials.service'

type Print = { size: StickerSize; paper: StickerPaper }

const tooSmall = (serial: string) =>
  new ORPCError('BAD_REQUEST', {
    message: `${serial} is too long for this sticker. Choose a larger sticker.`,
  })

export async function makeStoreNumbers(
  ctx: StoreContext,
  input: Print & {
    requestId: string
    variantId: string
    prefix: string
    count: number
    purchaseOrderLineId?: string | undefined
  },
  author: string,
) {
  const { size, paper, ...numbers } = input
  // Said before the numbers are made: they can never be taken back.
  const first = makeNumber(cleanPrefix(input.prefix), 1)
  if (!stickerBars(first, size)) throw tooSmall(first)
  return makeSerialNumbers(ctx, { ...numbers, print: { size, paper } }, author).catch(serialRefusal)
}

export async function printStickerSheet(
  ctx: StoreContext,
  input: Print & { variantId: string; serials: string[] },
): Promise<{ file: File }> {
  const { size, paper, variantId, serials } = input
  const found = await numbersToPrint(ctx, { variantId, serials, print: { size, paper } }).catch(
    serialRefusal,
  )
  const pdf = await renderStickersToBuffer({
    name: stickerName(found.title, found.variantTitle, size),
    serials: found.serials,
    size,
    paper,
  }).catch((err: unknown) => {
    if (!(err instanceof StickerTooSmallError)) throw err
    throw tooSmall(err.serial)
  })
  const name = `stickers-${found.serials[0]}-${dayKey(new Date())}.pdf`
  return { file: new File([pdf as Uint8Array<ArrayBuffer>], name, { type: 'application/pdf' }) }
}
