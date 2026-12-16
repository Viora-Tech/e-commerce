'use client'

import { useEffect, useRef, useState } from 'react'

type KitSlideNumberProps = {
  id?: string | undefined
}

const two = (n: number) => String(n).padStart(2, '0')

/**
 * Which slide this is ("01 / 04"), read from the carousel it sits in, so it stays right when slides
 * are added, hidden or moved. Outside a carousel it shows nothing.
 */
export default function KitSlideNumber({ id }: KitSlideNumberProps) {
  // Hooks
  const ref = useRef<HTMLParagraphElement>(null)
  const [text, setText] = useState('')

  useEffect(() => {
    const track = ref.current?.closest('[data-kit-carousel]')?.firstElementChild
    if (!track || !ref.current) return
    const slides = Array.from(track.children)
    const at = slides.findIndex((slide) => slide.contains(ref.current))
    if (at >= 0 && slides.length > 1) setText(`${two(at + 1)} / ${two(slides.length)}`)
  }, [])

  return (
    <p
      ref={ref}
      data-block-id={id}
      data-slide-number=""
      className="m-0 min-h-[1.125rem] font-(family-name:--font-heading) text-xs leading-normal tracking-[0.14em] text-(--foreground) uppercase tabular-nums opacity-75! max-md:in-data-film-corner:hidden md:in-data-film-corner:absolute md:in-data-film-corner:right-34! md:in-data-film-corner:bottom-10! md:in-data-film-corner:left-auto! md:in-data-film-corner:text-[0.8125rem]!"
    >
      {text}
    </p>
  )
}
