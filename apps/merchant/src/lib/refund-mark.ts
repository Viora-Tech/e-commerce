import * as SecureStore from 'expo-secure-store'
import { parseMark, type RefundMark } from './refund-plan'

/*
 * A refund on its way, per order, in the phone's keychain: written before the call goes out and
 * removed on a clear answer. It outlives the page and the app, so money whose answer was lost is
 * never simply sent again.
 */

const key = (orderId: string) => `koomerce.refundSent.${orderId}`

export async function readMark(orderId: string): Promise<RefundMark | 'unreadable' | null> {
  return parseMark(await SecureStore.getItemAsync(key(orderId)))
}

export const saveMark = (orderId: string, mark: RefundMark): Promise<void> =>
  SecureStore.setItemAsync(key(orderId), JSON.stringify(mark))

export const clearMark = (orderId: string): Promise<void> =>
  SecureStore.deleteItemAsync(key(orderId))
