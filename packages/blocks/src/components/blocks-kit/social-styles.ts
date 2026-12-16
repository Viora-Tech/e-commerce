/** The Social post's classes, whole so Tailwind finds them. Its badge and words sit on a picture, so their colours are fixed. */
export const SOCIAL_POST = {
  root: 'group/social relative block aspect-[9/16] w-[62vw] shrink-0 overflow-hidden rounded-[calc(var(--radius)*1.2)] border-[length:var(--border-width,0.0625rem)] border-(--border) bg-(--background) text-inherit no-underline hover:border-[color-mix(in_srgb,var(--foreground)_25%,var(--border))] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--primary) md:w-[clamp(12.5rem,22vw,17.5rem)] [&_img]:absolute [&_img]:inset-0 [&_img]:size-full! [&_img]:object-cover motion-safe:[&_img]:transition-transform motion-safe:[&_img]:duration-500 motion-safe:hover:[&_img]:scale-105',
  /** A card's corners, and the post rises under the pointer. */
  lift: '[&]:rounded-[calc(var(--radius)*1.5)] motion-safe:transition-transform motion-safe:duration-200 motion-safe:hover:-translate-y-1',
  badge:
    'absolute top-3 right-3 z-[2] inline-flex size-[1.875rem] items-center justify-center rounded-full bg-white/92 text-[#1f1f21] shadow-[0_0.125rem_0.5rem_rgb(0_0_0/12%)] group-hover/social:bg-[#1f1f21] group-hover/social:text-white motion-safe:transition-colors motion-safe:duration-200',
  caption:
    'absolute inset-x-0 bottom-0 z-[2] line-clamp-2 bg-[linear-gradient(to_top,rgb(0_0_0/72%)_0%,rgb(0_0_0/0%)_100%)] px-3! pt-8! pb-3! text-sm leading-[1.4] text-white',
}
