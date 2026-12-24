import { serverOnly } from './server-only-call'

/** `node:crypto` in the browser: see server-only-call.ts. */
export const createHmac = () => serverOnly('node:crypto createHmac')
export const timingSafeEqual = () => serverOnly('node:crypto timingSafeEqual')
