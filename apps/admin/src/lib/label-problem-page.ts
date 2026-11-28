/** SOURCE OF TRUTH: labelProblemPage — the readable 4xx answer `/api/shipments/<id>/label` gives
 * when the courier cannot hand a label over: an HTML page for the browser tab, JSON for a fetch. */
import { labelPageContent } from '@/data/label-sheet'
import { getCopy } from '@/lib/copy-server'

const escapeHtml = (text: string) =>
  text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')

/** Why there is no label: not made yet, the courier refused, none on file, or our own failure. */
export type LabelProblem = 'not_ready' | 'courier' | 'not_found' | 'unknown'

/**
 * 409 for a label not made yet (try again later), 424 when the courier refused (its words in
 * `message`), 404 when none is on file, 422 for a failure on our side. Never a 5xx: a 502 here was
 * swapped by Cloudflare for its own "Bad gateway" page, so staff never saw the reason (#2503).
 */
const STATUS: Record<LabelProblem, number> = {
  not_ready: 409,
  courier: 424,
  not_found: 404,
  unknown: 422,
}

/**
 * The answer when the label cannot be shown. "Print label" opens the route in a new tab, so a
 * browser asking for HTML gets a small page with the sentence; anything else (a `fetch`, a
 * script) gets `{ error: { code, message } }` with the same status.
 */
export async function labelProblemPage(
  request: Request,
  problem: LabelProblem,
  message?: string | undefined,
): Promise<Response> {
  const copy = await getCopy(labelPageContent)
  const words = message?.trim() || copy.unknown
  const status = STATUS[problem]
  const headers = { 'Cache-Control': 'no-store' }
  if (!(request.headers.get('accept') ?? '').includes('text/html')) {
    return Response.json({ error: { code: problem, message: words } }, { status, headers })
  }
  const title = problem === 'not_ready' ? copy.title : copy.failedTitle
  const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(title)}</title></head><body style="font-family:system-ui,sans-serif;max-width:36rem;margin:3rem auto;padding:0 1rem;line-height:1.5;color:#1a1a1a;background:#fff"><h1 style="font-size:1.25rem">${escapeHtml(title)}</h1><p>${escapeHtml(words)}</p><p style="color:#666">${escapeHtml(copy.close)}</p></body></html>`
  return new Response(html, {
    status,
    headers: { ...headers, 'Content-Type': 'text/html; charset=utf-8' },
  })
}
