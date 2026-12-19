import { blocksArticleContent as copy } from '../../data/blocks-theme-article'
import { SHARE } from './blocks-pdp-styles'

type BlocksArticleSharePillsProps = {
  /** The post's address and title, ready for a link. */
  url: string
  title: string
  label: string
}

/** Share links in words: X, Facebook, WhatsApp and email. */
export default function BlocksArticleSharePills({
  url,
  title,
  label,
}: BlocksArticleSharePillsProps) {
  // Render logic
  const links = [
    ['X', `https://x.com/intent/post?url=${url}&text=${title}`],
    ['Facebook', `https://www.facebook.com/sharer/sharer.php?u=${url}`],
    ['WhatsApp', `https://wa.me/?text=${title}%20${url}`],
  ] as const

  return (
    <div className={SHARE.root} data-slot="article-share">
      {label ? <span>{label}</span> : null}
      {links.map(([name, href]) => (
        <a
          key={name}
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          className={SHARE.pill}
          aria-label={copy.ui.share(name)}
        >
          {name}
        </a>
      ))}
      <a
        href={`mailto:?subject=${title}&body=${url}`}
        className={SHARE.pill}
        aria-label={copy.ui.shareByEmail}
      >
        {copy.ui.email}
      </a>
    </div>
  )
}
