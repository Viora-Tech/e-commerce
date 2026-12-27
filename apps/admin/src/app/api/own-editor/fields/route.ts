import { auth } from '@/lib/auth'
import { fieldManifest } from '@/lib/own-editor/field-manifest'

const LIST = /^[a-z0-9-]{1,60}(,[a-z0-9-]{1,60}){0,40}$/

/** `?apps=a,b&packs=x`: ids only; anything else is read as none. */
const listOf = (value: string | null) => (value && LIST.test(value) ? value.split(',') : [])

/**
 * The own theme editor's section fields as JSON (`lib/own-editor/field-manifest.ts`): no store
 * data, the same for every store with the same apps and theme packs. Signed-in members only.
 */
export async function GET(request: Request) {
  const session = await auth().api.getSession({ headers: request.headers })
  if (!session) return new Response('Unauthorized', { status: 401 })
  const url = new URL(request.url)
  const body = fieldManifest(
    listOf(url.searchParams.get('apps')),
    listOf(url.searchParams.get('packs')),
  )
  return new Response(body, {
    headers: {
      'content-type': 'application/json; charset=utf-8',
      // Same build, same answer: the browser keeps it for the editing session.
      'cache-control': 'private, max-age=3600',
    },
  })
}
