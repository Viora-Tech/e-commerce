import { serverOnly, serverOnlyClass } from './server-only-call'

/** `node:http` in the browser: see server-only-call.ts. */
export const Agent = serverOnlyClass('node:http Agent')
export const request = () => serverOnly('node:http request')
export type IncomingMessage = never
