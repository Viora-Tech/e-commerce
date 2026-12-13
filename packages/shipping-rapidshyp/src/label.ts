/**
 * Reading RapidShyp's Label PDF answer (`generate_label`), whatever shape it comes in.
 *
 * Its docs (Forward B2C › Shipments › GET Label PDF, v1 and v2 pages, read 13 Dec 2026) show one
 * answer: `{ status: true, remarks, labelData: [{ shipmentId, labelURL, labelRemarks }] }`, with
 * `labelURL` a public S3 link. Booking #2580 (Amazon Shipping Surface, 13 Dec 2026) got an
 * answer with no https `labelURL` while RapidShyp's panel offered "Download Label", and we did
 * not keep what it said. So the answer is read loosely: a link under `labelURL`, `label_url`,
 * `labelUrl` or `url` (per item or at the top), http or https; a PDF sent inline as base64
 * (starts `JVBERi`, which is `%PDF`); `labelData` as a list, one object or a string. With none
 * of those, `said` is a short, link-free summary of the answer for the staff message, so the
 * next failure shows what RapidShyp actually sent.
 */

type LabelEntry = Record<string, unknown>

export type LabelResponse = {
  status?: unknown
  remarks?: unknown
  message?: unknown
  labelData?: unknown
  data?: unknown
} & LabelEntry

/** What a Label PDF answer gave: a link, the PDF itself, or neither and what it said. */
export type LabelRead = { url?: string | undefined; pdf?: Uint8Array | undefined; said: string }

const URL_KEYS = ['labelURL', 'label_url', 'labelUrl', 'url', 'labelLink', 'label_link'] as const
const INLINE_KEYS = ['label', 'labelData', 'label_data', 'pdf', 'base64', 'labelPdf', 'file']
const REMARK_KEYS = ['labelRemarks', 'label_remarks', 'remarks', 'remark', 'message', 'status']

const isLink = (v: unknown): v is string => typeof v === 'string' && /^https?:\/\/\S+$/i.test(v)

/** A base64 PDF (optionally a `data:` URL) as bytes, else undefined. */
function inlinePdf(v: unknown): Uint8Array | undefined {
  if (typeof v !== 'string') return undefined
  const b64 = v.replace(/^data:application\/pdf;base64,/i, '').replace(/\s+/g, '')
  if (!b64.startsWith('JVBERi')) return undefined
  try {
    return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))
  } catch {
    return undefined
  }
}

/** The answer's label items: `labelData` (or `data`) as a list, one object, or none. */
function entriesOf(r: LabelResponse): LabelEntry[] {
  const raw = Array.isArray(r.labelData) || isObject(r.labelData) ? r.labelData : r.data
  if (Array.isArray(raw)) return raw.filter(isObject)
  return isObject(raw) ? [raw] : []
}

function isObject(v: unknown): v is LabelEntry {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

/** A short value for the summary: links hidden (S3 links can carry signatures), 80 chars. */
const brief = (v: unknown) =>
  String(typeof v === 'object' ? JSON.stringify(v) : v)
    .replace(/https?:\/\/\S+/gi, '<link>')
    .slice(0, 80)

/** RapidShyp's answer, short and link-free: its status, remark and each item's fields. */
function summary(r: LabelResponse, entries: LabelEntry[]): string {
  const top = [
    `status ${brief(r.status)}`,
    r.remarks != null ? `"${brief(r.remarks)}"` : null,
    r.message != null ? `message "${brief(r.message)}"` : null,
  ]
  const items = entries.map((e) => {
    const remark = REMARK_KEYS.map((k) => e[k]).find((v) => v != null && v !== '')
    const empty = URL_KEYS.filter((k) => k in e && !isLink(e[k])).map(
      (k) => `${k} ${JSON.stringify(brief(e[k]))}`,
    )
    return [
      `fields ${Object.keys(e).join(', ') || 'none'}`,
      ...empty,
      remark ? `"${brief(remark)}"` : null,
    ]
      .filter(Boolean)
      .join(' ')
  })
  const data =
    entries.length > 0
      ? `labelData: ${items.join(' | ')}`
      : `labelData ${brief(r.labelData ?? null)}, fields ${Object.keys(r).join(', ') || 'none'}`
  return [...top, data].filter(Boolean).join(', ').slice(0, 400)
}

/** Read a Label PDF answer: the first link or inline PDF in it, and what it said. */
export function readLabel(r: LabelResponse | null | undefined): LabelRead {
  const answer: LabelResponse = r ?? {}
  const entries = entriesOf(answer)
  const places: LabelEntry[] = [...entries, answer]
  for (const place of places) {
    const url = URL_KEYS.map((k) => place[k]).find(isLink)
    if (url) return { url, said: '' }
  }
  for (const place of places) {
    for (const key of [...INLINE_KEYS, ...URL_KEYS]) {
      const pdf = inlinePdf(place[key])
      if (pdf) return { pdf, said: '' }
    }
  }
  return { said: summary(answer, entries) }
}
