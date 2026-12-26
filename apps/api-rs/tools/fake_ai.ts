/**
 * A local fake of the AI Gateway's language-model endpoint (parity runs only; never a real
 * model, never a real key). Both sides are pointed at it: TS through a `fetch` patch that rewrites
 * `https://ai-gateway.vercel.sh` to this server and tags its requests `x-ai-side: ts`; api-rs
 * through `AI_GATEWAY_BASE_URL`. Every request is recorded so the sweep can check both sides sent
 * the same body and headers.
 *
 * Answers (`generateText` + `Output.object`), picked from the JSON schema's properties:
 *   - `reply`: a fixed review reply;
 *   - `subject` (Autopilot campaign copy): fixed copy with extra spaces;
 *   - `query`: `FROM sales\nSHOW orders`, or `FROM nowhere` (a query that does not parse) when the
 *     request text contains "nonsense", so the writer's retry and its error answer are exercised;
 *   - `faq` (store knowledge scan, outside-meta): draft facts with extra spaces, a repeated brand
 *     and more than 12 tags, so the knowledge base's own trims are exercised;
 *   - a request text containing "boom" answers 500 (both retries), so the call fails.
 */

export type AiSeen = { side: 'ts' | 'rs'; path: string; headers: Record<string, string>; body: unknown }

const U = { inputTokens: { total: 120, noCache: 120 }, outputTokens: { total: 30, text: 30 } }
const KEPT = ['authorization', 'content-type', 'user-agent', 'ai-gateway-auth-method', 'ai-gateway-protocol-version', 'ai-language-model-id', 'ai-language-model-specification-version', 'ai-language-model-streaming']

export function startAiFake(port: number) {
  const log: AiSeen[] = []
  const server = Bun.serve({
    port,
    hostname: '127.0.0.1',
    async fetch(req) {
      const url = new URL(req.url)
      const text = await req.text()
      let body: unknown = text
      try {
        body = JSON.parse(text)
      } catch {}
      const headers: Record<string, string> = {}
      for (const k of KEPT) {
        const v = req.headers.get(k)
        if (v !== null) headers[k] = v
      }
      log.push({ side: req.headers.get('x-ai-side') === 'ts' ? 'ts' : 'rs', path: url.pathname, headers, body })
      if (!url.pathname.endsWith('/language-model')) return Response.json({ error: { message: 'not here' } }, { status: 404 })
      if (text.includes('boom')) return Response.json({ error: { message: 'fake outage', type: 'internal_server_error' } }, { status: 500 })
      const props = ((body as { responseFormat?: { schema?: { properties?: Record<string, unknown> } } }).responseFormat?.schema?.properties ?? {}) as Record<string, unknown>
      let out: Record<string, unknown> = {}
      if ('reply' in props) out = { reply: '  Thank you for the kind words! We are glad it works well for you.  ' }
      else if ('query' in props) out = { query: text.includes('nonsense') ? 'FROM nowhere' : 'FROM sales\nSHOW orders' }
      // content10: Autopilot's campaign copy (spaces and a long body to exercise the clamps).
      // outside-meta: "Scan my store" (StoreKnowledgeSchema).
      else if ('faq' in props) out = { description: '  Parity sells keyboards and mice.  ', audience: 'Gamers in India.', founded: '', location: 'Delhi', brands: ['Wooting', ' wooting ', 'ATK', 'Wooting'], categories: Array.from({ length: 14 }, (_, i) => `Kind ${i + 1}`), values: [], style: '', shipping: 'Ships across India in 3 to 5 days.', payments: '', returns: '', support: 'Email support@example.test.', faq: [{ q: ' Do you ship abroad? ', a: ' Not yet. ' }, { q: '', a: 'dropped' }] }
      else if ('subject' in props) out = { subject: 'Fresh picks  for you', previewText: 'New things just landed.', heading: 'Just in', body: '  We added a few new things. Have a look before they go.  ', button: 'Take a look' }
      return Response.json({ content: [{ type: 'text', text: JSON.stringify(out) }], finishReason: { unified: 'stop', raw: 'end_turn' }, usage: U, warnings: [] })
    },
  })
  const origin = `http://127.0.0.1:${server.port}`
  return {
    origin,
    /** Everything recorded since the last call, by side. */
    take() {
      const all = log.splice(0)
      return { ts: all.filter((x) => x.side === 'ts').map(({ side: _s, ...x }) => x), rs: all.filter((x) => x.side === 'rs').map(({ side: _s, ...x }) => x) }
    },
    stop: () => server.stop(true),
  }
}

/** Points TS's fetch at the fake for the AI Gateway host; every other request goes through. */
export function installAiFetchShim(origin: string) {
  const real = globalThis.fetch
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
    if (url.startsWith('https://ai-gateway.vercel.sh')) {
      const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined))
      headers.set('x-ai-side', 'ts')
      return real(origin + url.slice('https://ai-gateway.vercel.sh'.length), { ...init, headers })
    }
    if (url.startsWith('https://openrouter.ai')) throw new Error('parity: OpenRouter is not faked')
    return real(input as string, init)
  }) as typeof fetch
}
