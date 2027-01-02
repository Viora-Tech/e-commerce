/**
 * The shell's data sent inside the page (`<script type="application/json" id="shell-data">`), so
 * the sidebar paints on the first frame of a first visit. scripts/serve.ts writes it
 * (src/lib/shell-prefetch.ts), the browser reads it before the router starts (shell-boot.ts).
 * No React and no API client here: the server imports this file too.
 */
import { StandardRPCJsonSerializer } from '@orpc/client/standard'
import type { Session, StoreOption } from './session'
import type { Shell } from './shell'
import type { ShellData } from './shell-queries'

export const SHELL_DATA_ID = 'shell-data'
export const INLINE_SHELL_VERSION = 1

/** `store.shell` as the RPC route answered it (`{ json, meta }`): Dates and the like survive. */
export type RpcBody = { json?: unknown; meta?: unknown[] }

export type InlineShell = {
  v: typeof INLINE_SHELL_VERSION
  session: Session
  stores: StoreOption[]
  shell: RpcBody | null
  storefrontUrl: string
}

/**
 * Addresses that never show the admin shell (sign-in, invitations, OAuth, onboarding, the
 * platform pages): the server does not read the shell for them and the browser does not start it.
 */
const NO_SHELL = ['/login', '/oauth', '/accept-invitation', '/onboarding', '/platform']

export function isShellPath(pathname: string): boolean {
  return !NO_SHELL.some((p) => pathname === p || pathname.startsWith(`${p}/`))
}

/**
 * JSON that is safe inside a `<script>` element: `<`, `>` and `&` can never close the element or
 * open a comment, and U+2028/U+2029 are escaped too. JSON.parse reads the escapes back unchanged.
 */
export function jsonForScript(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029')
}

/** The page with the shell's data placed just before `</head>`; unchanged when there is no head. */
export function injectShellData(html: string, payload: InlineShell): string {
  const at = html.indexOf('</head>')
  if (at < 0) return html
  const tag = `<script type="application/json" id="${SHELL_DATA_ID}">${jsonForScript(payload)}</script>`
  return html.slice(0, at) + tag + html.slice(at)
}

/**
 * When the page carries no shell data: the session read starts while the app's code is still
 * downloading (`fetchSession` picks the answer up once, src/lib/session.ts).
 */
export const EARLY_SESSION_SCRIPT =
  '<script>window.__shellSession=fetch("/api/auth/get-session",{credentials:"include",headers:{accept:"application/json"}}).catch(function(){return null})</script>'

export function injectEarlySession(html: string): string {
  const at = html.indexOf('</head>')
  return at < 0 ? html : html.slice(0, at) + EARLY_SESSION_SCRIPT + html.slice(at)
}

const serializer = new StandardRPCJsonSerializer()

/** An RPC body read back into the procedure's output. */
export function fromRpcBody(body: RpcBody): unknown {
  return serializer.deserialize(body.json, (body.meta ?? []) as never)
}

/** The shell query's data from the page, or null when the page carries none (or it is broken). */
export function readInlineShell(doc: Pick<Document, 'getElementById'>): ShellData | null {
  const el = doc.getElementById(SHELL_DATA_ID)
  if (!el?.textContent) return null
  try {
    const p = JSON.parse(el.textContent) as InlineShell
    if (p?.v !== INLINE_SHELL_VERSION || !p.session?.user?.id || !Array.isArray(p.stores))
      return null
    return {
      session: p.session,
      stores: p.stores,
      shell: p.shell ? (fromRpcBody(p.shell) as Shell) : null,
      storefrontUrl: typeof p.storefrontUrl === 'string' ? p.storefrontUrl : '',
    }
  } catch {
    return null
  } finally {
    // Read once: a later soft reload must not pick up old numbers.
    el.remove?.()
  }
}
