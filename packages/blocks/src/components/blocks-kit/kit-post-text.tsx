'use client'

import { usePost } from './post-scope'
import { POST_PIECE } from './post-styles'

export type KitPostTextProps = {
  id?: string | undefined
  shows: 'label' | 'title' | 'excerpt' | 'date' | 'more'
  /** The excerpt is cut to this many letters, dots included; 0 keeps it all. */
  letters: number
  /** The words of "Read"; in the label, the series' name in place of the blog's. */
  words: string
}

const cut = (text: string, letters: number) =>
  letters > 3 && text.length > letters ? `${text.slice(0, letters - 3)}...` : text

/** One piece of the post around it: its series and number, title, excerpt, date, or "Read". */
export default function KitPostText({ id, shows, letters, words }: KitPostTextProps) {
  // Hooks
  const post = usePost()

  // Early returns
  if (!post) return null

  // Render logic
  const named = words.trim()
  const series = named || post.blogTitle
  const text = {
    label: post.number ? `${series} - ${post.number}` : series,
    title: post.title,
    excerpt: cut(post.excerpt, Number(letters) || 0),
    date: post.dateLabel,
    more: named ? `${named} →` : '',
  }[shows]
  if (!text) return null

  return shows === 'title' ? (
    <h3 data-block-id={id} className={POST_PIECE.title}>
      <a href={post.href} className={POST_PIECE.link}>
        {text}
      </a>
    </h3>
  ) : (
    <p
      data-block-id={id}
      className={POST_PIECE[shows]}
      {...(shows === 'more' ? { 'aria-hidden': true } : {})}
    >
      {text}
    </p>
  )
}
