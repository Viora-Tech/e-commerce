import { serverOnly, serverOnlyClass } from './server-only-call'

/** `node:https` in the browser: see server-only-call.ts. */
export const Agent = serverOnlyClass('node:https Agent')
export const request = () => serverOnly('node:https request')
