/**
 * Browser stand-ins for the Node built-ins that shared packages import at the top of a file
 * whose other exports the admin's pages do use (`@commerce/shipping`'s barrel pulls in its
 * courier connection pool, `@commerce/payments` its timing-safe compare). Next's bundler gives
 * the browser empty modules for these; Vite's stand-in throws as soon as a name is read, so the
 * SPA maps each module to a file that names its exports and throws only if one is called.
 */
export function serverOnly(name: string): never {
  throw new Error(`${name} runs on the server only`)
}

/** A class that cannot be built in the browser. */
export function serverOnlyClass(name: string) {
  return class {
    constructor() {
      serverOnly(name)
    }
  }
}
