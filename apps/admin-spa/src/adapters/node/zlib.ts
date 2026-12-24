import { serverOnly } from './server-only-call'

/** `node:zlib` in the browser: see server-only-call.ts. */
export const brotliDecompressSync = () => serverOnly('node:zlib brotliDecompressSync')
export const gunzipSync = () => serverOnly('node:zlib gunzipSync')
export const inflateSync = () => serverOnly('node:zlib inflateSync')
