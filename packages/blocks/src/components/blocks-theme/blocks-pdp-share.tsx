'use client'

import { useEffect, useState } from 'react'
import { blocksProductContent as copy } from '../../data/blocks-theme-product'
import Icon from '../icon'
import BlocksCardHint from './blocks-card-hint'
import { SHARE } from './blocks-pdp-styles'
import { useProductScope } from './blocks-product-scope'

type BlocksPdpShareProps = {
  label?: string | undefined
  /** Bare icons (Telegram too), without the circles and the Copy link button. */
  plain?: boolean | undefined
  editing?: boolean | undefined
}

const NETWORKS = [
  {
    key: 'whatsapp',
    icon: 'whatsapp',
    href: (u: string, t: string) => `https://wa.me/?text=${encodeURIComponent(`${t} ${u}`)}`,
  },
  {
    key: 'facebook',
    icon: 'facebook',
    href: (u: string) => `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(u)}`,
  },
  {
    key: 'x',
    icon: 'twitter',
    href: (u: string, t: string) =>
      `https://x.com/intent/post?url=${encodeURIComponent(u)}&text=${encodeURIComponent(t)}`,
  },
] as const

const TELEGRAM = {
  key: 'telegram',
  icon: 'telegram',
  href: (u: string) => `https://t.me/share/url?url=${encodeURIComponent(u)}`,
} as const

/** The bare icons' order: WhatsApp, X, Facebook, Telegram. */
const PLAIN = [NETWORKS[0], NETWORKS[2], NETWORKS[1], TELEGRAM]

/** Share links for the product (WhatsApp, Facebook, X) and a copy link button. */
export default function BlocksPdpShare({
  label,
  plain = false,
  editing = false,
}: BlocksPdpShareProps) {
  // Hooks
  const { product } = useProductScope()
  const [url, setUrl] = useState('')
  const [copied, setCopied] = useState(false)

  // The page's full address is only known in the browser.
  useEffect(() => {
    if (product) setUrl(`${window.location.origin}/products/${product.handle}`)
  }, [product])

  // Event handlers
  const handleCopy = async () => {
    if (!url) return
    await navigator.clipboard?.writeText(url).catch(() => undefined)
    setCopied(true)
  }

  // Early returns
  if (!product) return editing ? <BlocksCardHint text={copy.hints.noProduct} /> : null

  return (
    <div className={SHARE.root} data-slot="share">
      {label ? <span>{label}</span> : null}
      {(plain ? PLAIN : NETWORKS).map((n) => (
        <a
          key={n.key}
          href={url ? n.href(url, product.title) : undefined}
          target="_blank"
          rel="noopener noreferrer"
          className={plain ? SHARE.plain : SHARE.link}
          aria-label={`${label || copy.defaults.shareLabel}: ${n.key}`}
        >
          <Icon name={n.icon} size={16} />
        </a>
      ))}
      {plain ? null : (
        <button type="button" className={SHARE.copy} onClick={handleCopy} aria-live="polite">
          {copied ? copy.ui.copied : copy.ui.copyLink}
        </button>
      )}
    </div>
  )
}
