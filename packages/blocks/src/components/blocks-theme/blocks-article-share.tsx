import { blocksArticleContent as copy } from '../../data/blocks-theme-article'
import type { BlocksArticleView } from '../../types'
import Icon from '../icon'
import BlocksArticleSharePills from './blocks-article-share-pills'
import BlocksCardHint from './blocks-card-hint'
import { SHARE } from './blocks-pdp-styles'

type BlocksArticleShareProps = {
  view: BlocksArticleView | undefined
  label: string
  /** `pills`: each network's name in a pill, X first and email last. */
  look?: 'icons' | 'pills' | undefined
  editing: boolean
}

const NETWORKS = [
  {
    name: 'WhatsApp',
    icon: 'whatsapp',
    href: (url: string, title: string) => `https://wa.me/?text=${title}%20${url}`,
  },
  {
    name: 'Facebook',
    icon: 'facebook',
    href: (url: string) => `https://www.facebook.com/sharer/sharer.php?u=${url}`,
  },
  {
    name: 'X',
    icon: 'twitter',
    href: (url: string, title: string) => `https://x.com/intent/post?url=${url}&text=${title}`,
  },
] as const

/** Plain links that share the post: no third-party script loads on the page. */
export default function BlocksArticleShare({
  view,
  label,
  look,
  editing,
}: BlocksArticleShareProps) {
  // Early returns
  if (!view) return editing ? <BlocksCardHint text={copy.hints.noPost} /> : null

  // Render logic
  const url = encodeURIComponent(view.url)
  const title = encodeURIComponent(view.title)

  if (look === 'pills') return <BlocksArticleSharePills url={url} title={title} label={label} />

  return (
    <div className={SHARE.root} data-slot="article-share">
      {label ? <span>{label}</span> : null}
      {NETWORKS.map((n) => (
        <a
          key={n.name}
          href={n.href(url, title)}
          target="_blank"
          rel="noopener noreferrer"
          className={SHARE.link}
          aria-label={copy.ui.share(n.name)}
        >
          <Icon name={n.icon} size={16} />
        </a>
      ))}
    </div>
  )
}
