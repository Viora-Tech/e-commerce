'use client'

import { useLayerSearch } from '@/lib/customize-layer-search'

type LayerNameProps = { text: string }

/** A Layers row's words, with what the search found in them picked out (frame 71). */
export default function LayerName({ text }: LayerNameProps) {
  // Hooks
  const words = useLayerSearch()?.words ?? ''

  // Render logic
  const at = words ? text.toLowerCase().indexOf(words) : -1
  if (at === -1) return text
  return (
    <>
      {text.slice(0, at)}
      <mark className="rounded-xs bg-current/15 text-inherit">
        <span className="font-medium">{text.slice(at, at + words.length)}</span>
      </mark>
      {text.slice(at + words.length)}
    </>
  )
}
