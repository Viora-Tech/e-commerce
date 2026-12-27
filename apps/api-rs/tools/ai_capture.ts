/**
 * What the AI SDK sends, captured with a fake `fetch` (no network, no key): the request bodies
 * and headers for `generateText` + `Output.object` and `streamText` with tools and an approval,
 * through `@ai-sdk/gateway` and `@openrouter/ai-sdk-provider`, plus the stream parts the SDK
 * reads back; and the JSON schemas and fixed instructions of the features api-rs ports.
 * `src/procs/ai_client.rs` builds the same bodies (its unit tests read this file).
 *   cd packages/api && bun --no-env-file ../../apps/api-rs/tools/ai_capture.ts > ../../apps/api-rs/tools/ai_capture.json
 */
// Run from packages/api: packages and node_modules are read from there.
const API = `${process.cwd().replaceAll('\\', '/')}/`
const AI = `${API}../ai/`
const fromAi = (s: string) => import(Bun.resolveSync(s, AI))
const fromApi = (s: string) => import(Bun.resolveSync(s, API))
const { generateText, streamText, Output, tool, isStepCount } = await fromAi('ai')
const { createGateway } = await fromAi('@ai-sdk/gateway')
const { createOpenRouter } = await fromAi('@openrouter/ai-sdk-provider')
const { z } = await fromAi('zod')
const feat = await import(`${AI}src/index.ts`)
const { queryLanguageReference } = await fromApi('@commerce/core/analytics-query')

const log: { url: string; headers: Record<string, string>; body: unknown }[] = []
let replies: (() => Response)[] = []
globalThis.fetch = (async (input: string | Request, init?: RequestInit) => {
  const url = typeof input === 'string' ? input : input.url
  const headers = Object.fromEntries(new Headers(init?.headers).entries())
  if (headers.authorization) headers.authorization = 'Bearer <key>'
  log.push({ url, headers, body: init?.body ? JSON.parse(String(init.body)) : null })
  const reply = replies.shift()
  return reply ? reply() : new Response('{"error":{"message":"no reply"}}', { status: 500 })
}) as typeof fetch
const json = (v: unknown) => () => new Response(JSON.stringify(v), { headers: { 'content-type': 'application/json' } })
const sse = (frames: unknown[]) => () =>
  new Response(frames.map((f) => `data: ${typeof f === 'string' ? f : JSON.stringify(f)}\n\n`).join(''), { headers: { 'content-type': 'text/event-stream' } })

const schema = z.object({ title: z.string().max(80), tags: z.array(z.string()).max(3), score: z.number().int().min(0).optional() })
const tools = {
  lookup: tool({ description: 'Look up a product', inputSchema: z.object({ q: z.string() }), execute: async (i: { q: string }) => ({ found: i.q }) }),
  change: tool({ description: 'Change a product', inputSchema: z.object({ id: z.string() }), execute: async () => ({ ok: true }) }),
}
const U = { inputTokens: { total: 10, noCache: 10 }, outputTokens: { total: 5, text: 5 } }
const OU = { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 }
const out: Record<string, unknown> = {}
async function run(name: string, model: unknown, kind: 'gen' | 'stream', rs: (() => Response)[]) {
  replies = rs
  log.length = 0
  const events: unknown[] = []
  try {
    if (kind === 'gen') {
      const r = await generateText({ model, instructions: 'You write.', messages: [{ role: 'user', content: [{ type: 'text', text: 'Hello' }] }], output: Output.object({ schema }), maxOutputTokens: 5000, temperature: 0.7, maxRetries: 1 })
      events.push({ output: r.output, usage: { inputTokens: r.usage.inputTokens, outputTokens: r.usage.outputTokens } })
    } else {
      const r = streamText({ model, instructions: 'You help.', messages: [{ role: 'user', content: 'Find x' }, { role: 'assistant', content: 'ok' }, { role: 'user', content: 'go' }], tools, toolApproval: { change: 'user-approval' }, stopWhen: isStepCount(6), maxOutputTokens: 4500, temperature: 0.2, maxRetries: 1 })
      for await (const p of r.fullStream) {
        if (['text-delta', 'tool-call', 'tool-result', 'tool-error', 'tool-approval-request', 'finish-step', 'error'].includes(p.type)) {
          events.push(p.type === 'finish-step' ? { type: p.type, inputTokens: p.usage.inputTokens, outputTokens: p.usage.outputTokens } : p.type === 'tool-approval-request' ? { type: p.type, name: p.toolCall.toolName, input: p.toolCall.input } : p)
        }
      }
    }
  } catch (e) {
    events.push({ error: String(e) })
  }
  out[name] = { requests: structuredClone(log), events }
}
const MODEL = 'anthropic/claude-haiku-5.5'
const gw = createGateway({ apiKey: 'k' })(MODEL)
const or = createOpenRouter({ apiKey: 'k' }).chat(MODEL)
const fin = (r: string) => ({ type: 'finish', usage: U, finishReason: { unified: r, raw: r } })
await run('gateway_generate', gw, 'gen', [json({ content: [{ type: 'text', text: '{"title":"T","tags":["a"]}' }], finishReason: { unified: 'stop', raw: 'end_turn' }, usage: U, warnings: [] })])
await run('gateway_stream', gw, 'stream', [
  sse([{ type: 'stream-start', warnings: [] }, { type: 'text-start', id: 't1' }, { type: 'text-delta', id: 't1', delta: 'Looking' }, { type: 'text-end', id: 't1' }, { type: 'tool-call', toolCallId: 'c1', toolName: 'lookup', input: '{"q":"mouse"}' }, fin('tool-calls')]),
  sse([{ type: 'tool-call', toolCallId: 'c2', toolName: 'change', input: '{"id":"p1"}' }, fin('tool-calls')]),
])
await run('openrouter_generate', or, 'gen', [json({ id: 'g1', model: MODEL, choices: [{ index: 0, message: { role: 'assistant', content: '{"title":"T","tags":["a"]}' }, finish_reason: 'stop' }], usage: OU })])
await run('openrouter_stream', or, 'stream', [
  sse([{ id: 's1', model: MODEL, choices: [{ index: 0, delta: { role: 'assistant', content: 'Looking' } }] }, { id: 's1', model: MODEL, choices: [{ index: 0, delta: { tool_calls: [{ index: 0, id: 'c1', type: 'function', function: { name: 'lookup', arguments: '{"q":"mouse"}' } }] } }] }, { id: 's1', model: MODEL, choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }], usage: OU }, '[DONE]']),
  sse([{ id: 's2', model: MODEL, choices: [{ index: 0, delta: { tool_calls: [{ index: 0, id: 'c2', type: 'function', function: { name: 'change', arguments: '{"id":"p1"}' } }] } }] }, { id: 's2', model: MODEL, choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }], usage: OU }, '[DONE]']),
])

// The features' schemas, as the SDK writes them into `responseFormat`.
async function schemaOf(s: unknown) {
  replies = [json({ content: [{ type: 'text', text: '{}' }], finishReason: { unified: 'stop', raw: 'stop' }, usage: U, warnings: [] })]
  log.length = 0
  await generateText({ model: gw, instructions: 'x', messages: [{ role: 'user', content: 'x' }], output: Output.object({ schema: s }), maxRetries: 0 }).catch(() => undefined)
  return (log[0]?.body as { responseFormat: { schema: unknown } }).responseFormat.schema
}
const features = {
  reviewReply: { schema: await schemaOf(feat.ReviewReplySchema) },
  storeKnowledge: { schema: await schemaOf(feat.StoreKnowledgeSchema) },
  queryWriter: { schema: await schemaOf(feat.QueryWriterSchema), instructions: feat.queryWriterInstructions(queryLanguageReference()) },
}
console.log(JSON.stringify({ sdk: out, features }, null, 1))
