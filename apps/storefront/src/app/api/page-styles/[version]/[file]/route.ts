import { devSectionFiles } from '@/lib/page-styles/dev-section-files'
import { sheetFile } from '@/lib/page-styles/serve'

type Context = { params: Promise<{ version: string; file: string }> }

/**
 * A page's stylesheet (`components/theme/page-styles.tsx`), written from its own address, so it
 * is the same for every store and any server can answer. The current version is cached for a year;
 * any other (an old page after a release, `now`) gets the whole current stylesheet, briefly. The
 * proxy leaves this path alone: it answers on a locked shop and with the database down.
 */
export async function GET(_request: Request, { params }: Context): Promise<Response> {
  const { version, file } = await params
  const { css, current } = sheetFile(version, file) ?? { css: devSectionFiles(), current: false }
  return new Response(css, {
    headers: {
      'content-type': 'text/css; charset=utf-8',
      'cache-control': current
        ? 'public, max-age=31536000, immutable'
        : 'public, max-age=60, s-maxage=60',
      'x-content-type-options': 'nosniff',
    },
  })
}
