/**
 * Orbit (`KitOrbit`, `KitOrbitItem`) and the Headline's changing word: the class strings, kept
 * whole here so Tailwind finds them. The keyframes are in `styles/effects.css`.
 */
export const ORBIT = {
  /** A square on a computer with the other blocks in its middle; one column on a phone. */
  stage:
    'relative mx-auto! flex w-full max-w-[26.25rem] flex-col items-center gap-8 text-center md:aspect-square md:max-w-[53.75rem] md:justify-center md:gap-0 md:[container-type:inline-size] md:[&:has([data-orbit]:is(:hover,:focus-visible))_[data-orbit]]:[animation-play-state:paused] max-md:[&>:not([data-orbit])]:mt-4!',
  /** On a phone the pictures stand three across over the other blocks. */
  phoneGrid:
    'max-md:grid! max-md:max-w-none! max-md:grid-cols-3 max-md:gap-x-2! max-md:gap-y-3! max-md:[&>:not([data-orbit])]:col-span-3 max-md:[&_[data-orbit]>span]:size-full max-md:[&_[data-orbit]>span]:aspect-square',
  held: '[&_[data-orbit]]:[animation-play-state:paused]!',
  /** One picture: its place on the ring is `--orbit-i` of `--orbit-n`, the first at the top. */
  item: 'block text-inherit no-underline [--orbit-a:calc(360deg/var(--orbit-n)*var(--orbit-i)-90deg)] [--orbit-r:40cqw] md:absolute md:top-1/2 md:left-1/2 md:-translate-x-1/2 md:-translate-y-1/2 md:transform-[rotate(var(--orbit-a))_translateX(var(--orbit-r))_rotate(calc(var(--orbit-a)*-1))] motion-safe:md:animate-[kit-orbit_var(--orbit-time)_linear_infinite] focus-visible:outline-none',
  disc: 'relative block size-[clamp(11.25rem,68vw,17.5rem)] overflow-hidden rounded-full motion-safe:md:animate-[kit-float_8s_ease-in-out_infinite] motion-safe:md:[animation-delay:calc(var(--orbit-i)*-1.3s)] bg-[color-mix(in_srgb,var(--foreground)_4%,transparent)] transition-[scale] duration-250 hover:scale-[1.04] [a:focus-visible>&]:outline-2 [a:focus-visible>&]:outline-(--primary) md:size-[clamp(6.5rem,10vw,10.5rem)] [&_img]:absolute [&_img]:inset-0 [&_img]:size-full [&_img]:object-cover',
}

/** Each picture's place and how many there are, up to ten, so a missing one leaves no hole. */
export const ORBIT_PLACES = [
  [
    '[&>:nth-child(1_of_[data-orbit])]:[--orbit-i:0]',
    '[&>:nth-child(2_of_[data-orbit])]:[--orbit-i:1]',
    '[&>:nth-child(3_of_[data-orbit])]:[--orbit-i:2]',
    '[&>:nth-child(4_of_[data-orbit])]:[--orbit-i:3]',
    '[&>:nth-child(5_of_[data-orbit])]:[--orbit-i:4]',
    '[&>:nth-child(6_of_[data-orbit])]:[--orbit-i:5]',
    '[&>:nth-child(7_of_[data-orbit])]:[--orbit-i:6]',
    '[&>:nth-child(8_of_[data-orbit])]:[--orbit-i:7]',
    '[&>:nth-child(9_of_[data-orbit])]:[--orbit-i:8]',
    '[&>:nth-child(10_of_[data-orbit])]:[--orbit-i:9]',
  ].join(' '),
  [
    '[&:has(>:nth-child(1_of_[data-orbit])):not(:has(>:nth-child(2_of_[data-orbit])))]:[--orbit-n:1]',
    '[&:has(>:nth-child(2_of_[data-orbit])):not(:has(>:nth-child(3_of_[data-orbit])))]:[--orbit-n:2]',
    '[&:has(>:nth-child(3_of_[data-orbit])):not(:has(>:nth-child(4_of_[data-orbit])))]:[--orbit-n:3]',
    '[&:has(>:nth-child(4_of_[data-orbit])):not(:has(>:nth-child(5_of_[data-orbit])))]:[--orbit-n:4]',
    '[&:has(>:nth-child(5_of_[data-orbit])):not(:has(>:nth-child(6_of_[data-orbit])))]:[--orbit-n:5]',
    '[&:has(>:nth-child(6_of_[data-orbit])):not(:has(>:nth-child(7_of_[data-orbit])))]:[--orbit-n:6]',
    '[&:has(>:nth-child(7_of_[data-orbit])):not(:has(>:nth-child(8_of_[data-orbit])))]:[--orbit-n:7]',
    '[&:has(>:nth-child(8_of_[data-orbit])):not(:has(>:nth-child(9_of_[data-orbit])))]:[--orbit-n:8]',
    '[&:has(>:nth-child(9_of_[data-orbit])):not(:has(>:nth-child(10_of_[data-orbit])))]:[--orbit-n:9]',
    '[&:has(>:nth-child(10_of_[data-orbit]))]:[--orbit-n:10]',
  ].join(' '),
].join(' ')

export const HEADLINE = {
  box: 'm-0! w-full font-(family-name:--font-heading) text-(--foreground)',
  size: {
    big: 'text-[2.5rem]! leading-[1.2]! md:text-[3rem]!',
    medium: 'text-2xl leading-tight',
  },
  /** The marked word, on the accent, drawn in like a marker as it scrolls into view. */
  mark: 'inline-block -rotate-1 bg-linear-to-r from-(--primary) to-(--primary) bg-no-repeat px-2 text-(--primary-foreground) motion-safe:supports-[animation-timeline:view()]:animate-[kit-marker_linear_both] motion-safe:supports-[animation-timeline:view()]:[animation-range:entry_30%_entry_90%] motion-safe:supports-[animation-timeline:view()]:[animation-timeline:view()]',
  words: 'inline-grid overflow-hidden align-bottom [&>*]:[grid-area:1/1] [&>*]:whitespace-nowrap',
}
