import { StandardRPCJsonSerializer } from '@orpc/client/standard'
import { describe, expect, it } from 'vitest'
import {
  EARLY_SESSION_SCRIPT,
  type InlineShell,
  injectEarlySession,
  injectShellData,
  isShellPath,
  jsonForScript,
  readInlineShell,
  SHELL_DATA_ID,
} from './shell-inline'

const HTML =
  '<!doctype html><html><head><meta charset="UTF-8" /></head><body><div id="root"></div></body></html>'

function payload(over: Partial<InlineShell> = {}): InlineShell {
  return {
    v: 1,
    session: {
      user: { id: 'u1', name: 'Asha', email: 'asha@example.com', image: null },
      session: { id: 's1', activeOrganizationId: 'o1' },
    },
    stores: [{ id: 'o1', name: 'Waimers', slug: 'waimers' }],
    shell: null,
    storefrontUrl: 'https://waimers.in',
    ...over,
  }
}

/** The text between the injected script tags, as a browser's parser would see it. */
function scriptText(html: string): string {
  const open = `<script type="application/json" id="${SHELL_DATA_ID}">`
  const start = html.indexOf(open) + open.length
  return html.slice(start, html.indexOf('</script>', start))
}

/** A document stand-in holding the injected element. */
function docFrom(html: string) {
  let removed = false
  const el = {
    textContent: scriptText(html),
    remove: () => {
      removed = true
    },
  }
  return {
    doc: {
      getElementById: (id: string) => (id === SHELL_DATA_ID && !removed ? el : null),
    } as never,
    wasRemoved: () => removed,
  }
}

describe('jsonForScript', () => {
  it('never lets a value close the script element or open a comment', () => {
    const out = jsonForScript({ name: '</script><script>alert(1)</script><!-- & \u2028\u2029' })
    expect(out).not.toMatch(/[<>&\u2028\u2029]/)
    expect(JSON.parse(out)).toEqual({
      name: '</script><script>alert(1)</script><!-- & \u2028\u2029',
    })
  })
})

describe('injectShellData', () => {
  it('puts the data before </head> with hostile store names escaped', () => {
    const p = payload({
      stores: [{ id: 'o1', name: '</script><img src=x onerror=alert(1)>', slug: 'x' }],
    })
    const html = injectShellData(HTML, p)
    expect(html.indexOf(SHELL_DATA_ID)).toBeLessThan(html.indexOf('</head>'))
    // Only the injected script's own closing tag, nothing from the data.
    expect(html.match(/<\/script>/g)).toHaveLength(1)
    expect(html).not.toContain('<img')
    const { doc } = docFrom(html)
    expect(readInlineShell(doc)?.stores[0]?.name).toBe('</script><img src=x onerror=alert(1)>')
  })

  it('leaves a page without a head unchanged', () => {
    expect(injectShellData('<div></div>', payload())).toBe('<div></div>')
  })

  it('adds the early session read when there is no data', () => {
    expect(injectEarlySession(HTML)).toContain(EARLY_SESSION_SCRIPT)
    expect(injectEarlySession(HTML).indexOf('__shellSession')).toBeLessThan(
      injectEarlySession(HTML).indexOf('</head>'),
    )
  })
})

describe('readInlineShell', () => {
  it('reads the shell back, Dates included, and removes the element', () => {
    const at = new Date('2027-01-02T10:00:00.000Z')
    const [json, meta] = new StandardRPCJsonSerializer().serialize({ apps: [], trialEndsAt: at })
    const { doc, wasRemoved } = docFrom(injectShellData(HTML, payload({ shell: { json, meta } })))
    const data = readInlineShell(doc)
    expect(data?.session.user.id).toBe('u1')
    expect(data?.storefrontUrl).toBe('https://waimers.in')
    expect((data?.shell as unknown as { trialEndsAt: Date } | undefined)?.trialEndsAt).toEqual(at)
    expect(wasRemoved()).toBe(true)
    expect(readInlineShell(doc)).toBeNull()
  })

  it('is null for no element, broken JSON or another version', () => {
    expect(readInlineShell({ getElementById: () => null } as never)).toBeNull()
    const broken = { textContent: '{nope', remove() {} }
    expect(readInlineShell({ getElementById: () => broken } as never)).toBeNull()
    const other = { textContent: JSON.stringify({ ...payload(), v: 2 }), remove() {} }
    expect(readInlineShell({ getElementById: () => other } as never)).toBeNull()
  })
})

describe('isShellPath', () => {
  it('skips the pages without the admin shell', () => {
    expect(isShellPath('/')).toBe(true)
    expect(isShellPath('/orders/123')).toBe(true)
    expect(isShellPath('/login')).toBe(false)
    expect(isShellPath('/accept-invitation/abc')).toBe(false)
    expect(isShellPath('/platform/audit')).toBe(false)
    expect(isShellPath('/loginx')).toBe(true)
  })
})
