/** Serial numbers: how a refused scan reaches the screens, and adding a typed or pasted list. */
import { addSerials, parseSerialList, SerialError, type StoreContext } from '@commerce/core'
import { ORPCError } from '@orpc/server'

/**
 * A refused scan as a 400: the message is ready to show, `data.code` says which rule
 * (`SERIAL_ALREADY_SOLD`...) and `data.serial` which serial. Anything else is thrown on.
 */
export function serialRefusal(err: unknown): never {
  if (!(err instanceof SerialError)) throw err
  const data = { code: err.code, serial: err.serial ?? null }
  if (err.code === 'SERIAL_NOT_FOUND') {
    throw new ORPCError('NOT_FOUND', { message: err.message, data })
  }
  throw new ORPCError('BAD_REQUEST', { message: err.message, data })
}

export async function addStoreSerials(
  ctx: StoreContext,
  input: {
    variantId: string
    serials?: string[] | undefined
    list?: string | undefined
    locationId?: string | undefined
  },
  max: number,
  author: string,
) {
  const serials = [...(input.serials ?? []), ...parseSerialList(input.list ?? '')]
  if (serials.length > max) {
    throw new ORPCError('BAD_REQUEST', { message: `Add at most ${max} serials at a time.` })
  }
  const { variantId, locationId } = input
  return addSerials(ctx, { variantId, serials, locationId }, author).catch(serialRefusal)
}
