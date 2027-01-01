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
 *   - `seoTitle` (ai2, SEO "Fix with AI"): a quoted, too-long title and description and a long snippet;
 *   - a request text containing "boom" answers 500 (both retries), so the call fails.
 *
 * Streamed answers (`streamText`, askai: the admin's Ask AI): the user message carries a marker
 * `[[s:NAME]]`; the script registered under NAME (`fake.script(NAME, steps)`) gives each step's
 * parts (text, tool calls), step = the number of tool messages already in the prompt. Past the
 * script's end the model answers "Done." and stops. Frames are the gateway's own SSE parts.
 */
export type AiStepPart = { text: string } | { call: string; input: unknown }

export type AiSeen = { side: 'ts' | 'rs'; path: string; headers: Record<string, string>; body: unknown }

const U = { inputTokens: { total: 120, noCache: 120 }, outputTokens: { total: 30, text: 30 } }
const KEPT = ['authorization', 'content-type', 'user-agent', 'ai-gateway-auth-method', 'ai-gateway-protocol-version', 'ai-language-model-id', 'ai-language-model-specification-version', 'ai-language-model-streaming']

export function startAiFake(port: number) {
  const log: AiSeen[] = []
  const scripts = new Map<string, AiStepPart[][]>()
  const streamed = (body: unknown, text: string) => {
    const name = /\[\[s:([\w-]+)\]\]/.exec(text)?.[1] ?? ''
    const prompt = ((body as { prompt?: { role: string }[] }).prompt ?? []) as { role: string }[]
    const step = prompt.filter((m) => m.role === 'tool').length
    const parts = scripts.get(name)?.[step] ?? [{ text: 'Done.' }]
    const frames: unknown[] = [{ type: 'stream-start', warnings: [] }]
    let calls = 0
    parts.forEach((p, i) => {
      if ('text' in p) {
        frames.push({ type: 'text-start', id: `t${i}` }, { type: 'text-delta', id: `t${i}`, delta: p.text }, { type: 'text-end', id: `t${i}` })
      } else {
        calls++
        frames.push({ type: 'tool-call', toolCallId: `call_${step}_${i}`, toolName: p.call, input: typeof p.input === 'string' ? p.input : JSON.stringify(p.input) })
      }
    })
    const r = calls ? 'tool-calls' : 'stop'
    frames.push({ type: 'finish', usage: U, finishReason: { unified: r, raw: r } })
    return new Response(frames.map((f) => `data: ${JSON.stringify(f)}\n\n`).join(''), { headers: { 'content-type': 'text/event-stream' } })
  }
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
      if (req.headers.get('ai-language-model-streaming') === 'true') return streamed(body, text)
      const props = ((body as { responseFormat?: { schema?: { properties?: Record<string, unknown> } } }).responseFormat?.schema?.properties ?? {}) as Record<string, unknown>
      let out: Record<string, unknown> = {}
      // ai2 (Inbox AI help): the agent's answer (practice scenario; response B when asked for a
      // second version), reply drafts with blanks, repeats and a fourth one, a summary with spaces.
      if ('action' in props) out = text.includes('Write a second version') ? { action: 'reply', reply: ' Version B: yes, we can help. ', productIds: [], handoffReason: null, summary: '', confidence: 80 } : { action: 'reply', reply: '  Yes, we can help with that.  ', productIds: ['not-shown'], handoffReason: null, summary: '', confidence: 91.6 }
      // A shopper asking for codes: one draft names a live code, one an ended one (dropped after).
      else if ('replies' in props && text.includes('any discount codes')) out = { replies: ['Use HOLIDAY for 500 off orders above 3,499.', 'Use DIWALI for 10% off.', 'We will check and come back.'] }
      else if ('replies' in props) out = { replies: ['  We ship in 3 days.  ', 'we ship in 3 days.', '   ', 'Yes, it is in stock.', 'A third draft.', 'A fourth draft (dropped).'] }
      else if ('about' in props) out = { about: '  The shopper asks how long delivery takes.  ', pending: ' A delivery date. ' }
      else if ('reply' in props) out = { reply: '  Thank you for the kind words! We are glad it works well for you.  ' }
      else if ('query' in props) out = { query: text.includes('nonsense') ? 'FROM nowhere' : 'FROM sales\nSHOW orders' }
      // content10: Autopilot's campaign copy (spaces and a long body to exercise the clamps).
      // outside-meta: "Scan my store" (StoreKnowledgeSchema).
      else if ('faq' in props) out = { description: '  Parity sells keyboards and mice.  ', audience: 'Gamers in India.', founded: '', location: 'Delhi', brands: ['Wooting', ' wooting ', 'ATK', 'Wooting'], categories: Array.from({ length: 14 }, (_, i) => `Kind ${i + 1}`), values: [], style: '', shipping: 'Ships across India in 3 to 5 days.', payments: '', returns: '', support: 'Email support@example.test.', faq: [{ q: ' Do you ship abroad? ', a: ' Not yet. ' }, { q: '', a: 'dropped' }] }
      // ai2: "Fix with AI" on SEO › Search opportunities (quotes, a title and description past the
      // limits and a snippet past 150 words, so every clamp is exercised).
      else if ('seoTitle' in props) out = { seoTitle: '“Ai2 Glass Pad – Smooth Glide Mouse Pad for Esports Players in India Today”', seoDescription: '  A tempered   glass mouse pad with a smooth, fast glide and steady stopping power, sized for low-sensitivity players, with a grippy base that stays put, all day long.  ', snippet: `Q: Is a glass pad good for esports?\nA: Yes, it glides fast and stays smooth for years.\n\n\n\n${Array.from({ length: 16 }, (_, i) => `Line ${i + 1} explains the glide and the grippy base in plain words.`).join(' ')}` }
      else if ('subject' in props) out = { subject: 'Fresh picks  for you', previewText: 'New things just landed.', heading: 'Just in', body: '  We added a few new things. Have a look before they go.  ', button: 'Take a look' }
      return Response.json({ content: [{ type: 'text', text: JSON.stringify(out) }], finishReason: { unified: 'stop', raw: 'end_turn' }, usage: U, warnings: [] })
    },
  })
  const origin = `http://127.0.0.1:${server.port}`
  return {
    origin,
    /** Registers the steps of a streamed answer (askai). */
    script: (name: string, steps: AiStepPart[][]) => void scripts.set(name, steps),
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
