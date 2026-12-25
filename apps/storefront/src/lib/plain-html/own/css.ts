import { OWN_STYLES } from './styles.generated'

/** The stylesheet of the own sections a page draws, placed where the React page has the blocks CSS. */
export function ownCss(pieces: ReadonlySet<keyof typeof OWN_STYLES>): string {
  const order: (keyof typeof OWN_STYLES)[] = [
    'frame',
    'imageBanner',
    'blog',
    'collection',
    'article',
    'collections',
    'notFound',
  ]
  const css = order.filter((k) => pieces.has(k)).map((k) => OWN_STYLES[k]).join('')
  return css ? `<style>${css}</style>` : ''
}
